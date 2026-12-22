import "server-only";
import { createHash } from "node:crypto";
import { caseRefOf, CASE_TYPES, classifyTopic, combineClassification, nameSignal, tagsFromName, type CaseType, type Category, type FolderPurpose, type Stage } from "@chairside/content";
import { inferCaptureSource, isWatchableMedia, mediaTypeOf, readCaptureInfo, watchOps, type CaptureSource, type ProviderKey, type WatchedFile } from "@chairside/media";
import { caseGate, placeInCase } from "@/lib/cases";
import { connectionToken } from "@/lib/cloud";
import { dispatch, registerInlineJob } from "@/lib/jobs";
import { generateKitForCase, generatePendingKits } from "@/lib/kits";
import { source } from "@/lib/media/connections";
import { ingestImage, readAsset } from "@/lib/media/process";
import { polishAsset } from "@/lib/polish";
import { createAdminClient } from "@/lib/supabase/admin";
import { ffmpegPath, processVideoFile } from "@/lib/video";
import { classifyPhoto } from "@/lib/vision";

/**
 * Cloud ingestion (Sprint 8). Two halves:
 *   syncMapping  — list what's new in one mapped folder and create one idempotent job per file.
 *   processJob   — move one job through new → cleaned → classified → paired → done, resumable
 *                  from any step and safe to retry.
 * Triggers: webhook (debounced per connection), 5-minute poll, Force Sync, retry sweep.
 * File names are read once at listing time to derive hints, then discarded.
 */

export const JOB_EVENTS = {
  connectionChanged: "cloud/connection.changed",
  mappingSync: "cloud/mapping.sync",
  processJob: "ingestion/job.process",
} as const;

export type Trigger = "poll" | "force_sync" | "webhook";
export const AUTO_RETRIES = 3;
const BACKOFF_MIN = [1, 5, 30];

export const refHash = (provider: string, id: string) => createHash("sha256").update(`${provider}:${id}`).digest("hex");

/** Hints derived from a file name (and its mapped folder's name); the file name itself is never stored. */
export function fileHints(file: Pick<WatchedFile, "name" | "mimeType">, folderName = "") {
  const category = classifyTopic(file.name) as Category;
  const name = nameSignal(file.name, folderName);
  return {
    media_type: mediaTypeOf(file.name, file.mimeType) ?? "photo",
    capture_source: inferCaptureSource(file.name, file.mimeType),
    hint_category: category,
    hint_tags: tagsFromName(file.name).slice(0, 20),
    name_case_type: name.caseType,
    name_confidence: name.confidence,
    stage: name.stage ?? null,
    case_ref: caseRefOf(file.name) ?? caseRefOf(folderName),
  };
}

export const nextAttemptAt = (attempts: number, now = Date.now()): string | null =>
  attempts >= AUTO_RETRIES ? null : new Date(now + BACKOFF_MIN[Math.min(attempts, BACKOFF_MIN.length - 1)] * 60_000).toISOString();

interface MappingRow {
  id: string;
  practice_id: string;
  connection_id: string;
  folder_id: string;
  folder_name: string;
  purpose: FolderPurpose;
  sync_cursor: string | null;
  file_count: number;
}

export interface SyncResult {
  listed: number;
  queued: number;
  videos: number;
  error?: string;
}

/** List one mapped folder and enqueue a job per new file. Never downloads anything itself. */
export async function syncMapping(mappingId: string, trigger: Trigger = "poll"): Promise<SyncResult> {
  const db = createAdminClient();
  const { data } = await db.from("folder_mappings").select("id, practice_id, connection_id, folder_id, folder_name, purpose, sync_cursor, file_count").eq("id", mappingId).eq("enabled", true).maybeSingle();
  const m = data as MappingRow | null;
  const res: SyncResult = { listed: 0, queued: 0, videos: 0 };
  if (!m) return res;
  const now = () => new Date().toISOString();
  try {
    const { token, provider, live } = await connectionToken(m.connection_id);
    if (provider === "sandbox") {
      await db.from("folder_mappings").update({ last_polled_at: now(), last_synced_at: now(), last_error: null }).eq("id", m.id);
      return res;
    }
    const { data: settings } = await db.from("practice_pipeline_settings").select("paused").eq("practice_id", m.practice_id).maybeSingle();
    const { files, cursor } = await watchOps(provider, live).listNewFiles(token, m.folder_id, m.sync_cursor);
    const toProcess: string[] = [];
    for (const file of files.slice(0, 200)) {
      res.listed++;
      if (!isWatchableMedia(file.name, file.size, file.mimeType)) continue;
      const hints = fileHints(file, m.folder_name);
      const video = hints.media_type === "video";
      const canVideo = Boolean(ffmpegPath());
      const { data: job } = await db
        .from("ingestion_jobs")
        .upsert(
          {
            practice_id: m.practice_id,
            mapping_id: m.id,
            provider,
            trigger,
            remote_ref_hash: refHash(provider, file.id),
            remote_file_id: file.id,
            remote_rev_hash: file.rev ? refHash(provider, `${file.id}@${file.rev}`) : null,
            size_bytes: file.size,
            ...hints,
            deferred_reason: settings?.paused ? "paused" : video && !canVideo ? "video_pipeline" : null,
          },
          // The same file seen by webhook and poll (or twice by either) yields one job.
          { onConflict: "practice_id,remote_ref_hash", ignoreDuplicates: true },
        )
        .select("id")
        .maybeSingle();
      if (!job) continue;
      res.queued++;
      if (video) res.videos++;
      if (!settings?.paused && (!video || canVideo)) toProcess.push(job.id);
    }
    await db
      .from("folder_mappings")
      .update({ sync_cursor: cursor, last_polled_at: now(), last_synced_at: now(), last_error: null, file_count: m.file_count + res.queued })
      .eq("id", m.id);
    for (const id of toProcess) await dispatch(JOB_EVENTS.processJob, { jobId: id });
    return res;
  } catch (err) {
    const msg = (err as Error).message.slice(0, 300);
    await db.from("folder_mappings").update({ last_error: msg, last_polled_at: now() }).eq("id", m.id);
    return { ...res, error: msg };
  }
}

interface JobRow {
  id: string;
  practice_id: string;
  mapping_id: string | null;
  provider: ProviderKey | "sandbox" | "upload";
  status: "new" | "cleaned" | "classified" | "paired" | "done" | "failed";
  attempts: number;
  asset_id: string | null;
  remote_file_id: string | null;
  media_type: "photo" | "video";
  hint_category: string | null;
  hint_tags: string[];
  deferred_reason: string | null;
  capture_source: CaptureSource;
  name_case_type: CaseType | null;
  name_confidence: number | null;
  stage: Stage | null;
  case_ref: string | null;
  classified_type: CaseType | null;
}

const JOB_COLUMNS =
  "id, practice_id, mapping_id, provider, status, attempts, asset_id, remote_file_id, media_type, hint_category, hint_tags, deferred_reason, capture_source, name_case_type, name_confidence, stage, case_ref, classified_type";

/**
 * Move a job forward from wherever it is. Failed jobs are claimed with a conditional update so two
 * workers can never retry the same job at once.
 */
export async function processJob(jobId: string, opts: { manual?: boolean } = {}): Promise<{ status: string; error?: string }> {
  const db = createAdminClient();
  let { data: job } = (await db.from("ingestion_jobs").select(JOB_COLUMNS).eq("id", jobId).maybeSingle()) as { data: JobRow | null };
  if (!job) return { status: "missing" };
  if (job.status === "done") return { status: "done" };
  if (job.media_type === "video" && !ffmpegPath()) {
    await db.from("ingestion_jobs").update({ deferred_reason: "video_pipeline" }).eq("id", job.id).eq("status", "new");
    return { status: job.status };
  }
  if (job.status === "failed") {
    if (!opts.manual && job.attempts >= AUTO_RETRIES) return { status: "failed" };
    const { data: claimed } = await db.from("ingestion_jobs").update({ status: "new", deferred_reason: null }).eq("id", job.id).eq("status", "failed").select(JOB_COLUMNS).maybeSingle();
    if (!claimed) return { status: "busy" };
    job = claimed as JobRow;
  }
  const step = async (status: JobRow["status"], extra: Record<string, unknown> = {}) => {
    const { error } = await db.from("ingestion_jobs").update({ status, ...extra }).eq("id", job!.id);
    if (error) throw new Error(error.message);
    job!.status = status;
  };

  try {
    let freshAsset = true;
    let purpose: FolderPurpose = "mixed";
    if (job.mapping_id) {
      const { data: mp } = await db.from("folder_mappings").select("purpose").eq("id", job.mapping_id).maybeSingle();
      purpose = (mp?.purpose as FolderPurpose) ?? "mixed";
    }

    // 1. new → cleaned: fetch, read capture time/camera, strip metadata into the private store.
    if (job.status === "new") {
      if (!job.mapping_id || !job.remote_file_id) throw new Error("This file can't be fetched again; re-add it to the folder.");
      const { data: map } = await db.from("folder_mappings").select("connection_id, mapped_by, cloud_connections(connected_by)").eq("id", job.mapping_id).maybeSingle();
      if (!map) throw new Error("The folder mapping was removed.");
      const { token, provider } = await connectionToken(map.connection_id);
      if (provider === "sandbox") throw new Error("Sandbox folders have no real files.");
      const uploader = (map.cloud_connections as unknown as { connected_by: string | null } | null)?.connected_by ?? map.mapped_by;
      if (!uploader) throw new Error("No user is linked to this cloud account.");
      const dl = await source(provider).source.download(token, job.remote_file_id);
      if (job.media_type === "video") {
        const v = await processVideoFile({ practiceId: job.practice_id, jobId: job.id, userId: uploader, source: provider, remoteRef: job.remote_file_id, bytes: dl.bytes });
        await step("cleaned", { asset_id: v.posterAssetId, deferred_reason: null, enhancement_status: "done" });
        job.asset_id = v.posterAssetId;
      } else {
        const capture = await readCaptureInfo(dl.bytes);
        const captureSource = capture.cameraMake ? inferCaptureSource("", null, capture.cameraMake) : job.capture_source;
        // ingestImage strips EXIF/XMP/IPTC/C2PA and stores the scrubbed baseline in the private clinical store.
        const r = await ingestImage({ practiceId: job.practice_id, userId: uploader, bytes: dl.bytes, source: provider, kind: "intraoral", sourceRef: job.remote_file_id, title: null });
        freshAsset = !r.duplicate;
        await step("cleaned", { asset_id: r.assetId, enhancement_status: "queued", captured_at: capture.takenAt, capture_source: captureSource });
        job.asset_id = r.assetId;
        job.capture_source = captureSource;
      }
    }

    // 2. cleaned → classified: image recognition + name + folder purpose.
    if (job.status === "cleaned") {
      const img = await readAsset(job.asset_id!, "edited");
      const vision = img ? await classifyPhoto(img.bytes, job.practice_id) : null;
      const name = { caseType: job.name_case_type ?? "unclassified", confidence: Number(job.name_confidence ?? 0), stage: job.stage };
      const c = combineClassification(vision, name, purpose);
      job.classified_type = c.caseType;
      job.stage = c.stage;
      const label = CASE_TYPES[c.caseType].label;
      await db
        .from("media_assets")
        .update({ tags: [...new Set([...job.hint_tags, c.caseType, ...(c.stage ? [c.stage] : [])])].slice(0, 20), title: `${label} photo`, kind: c.caseType === "team_lifestyle" ? "other" : "intraoral" })
        .eq("id", job.asset_id!)
        .is("title", null);
      await step("classified", {
        classified_type: c.caseType,
        classified_by: c.classifiedBy,
        classification_confidence: c.confidence,
        stage: c.stage,
        faces_visible: vision?.facesVisible ?? null,
      });
    }

    // 3. classified → paired: group into a case; before/after photos get locked by the database.
    let caseId: string | null = null;
    if (job.status === "classified") {
      const placed = await placeInCase({ practiceId: job.practice_id, mappingId: job.mapping_id, jobId: job.id, assetId: job.asset_id!, caseType: job.classified_type ?? "unclassified", caseRef: job.case_ref });
      caseId = placed.id;
      await step("paired", { case_id: placed.id });
    }

    // 4. paired → done: polish a separate copy, then (consent permitting) draft content.
    if (job.status === "paired") {
      if (job.media_type === "photo") {
        const p = await polishAsset(job.asset_id!, job.capture_source);
        await db.from("ingestion_jobs").update({ enhancement_status: p.outcome }).eq("id", job.id);
      }
      if (!caseId) {
        const { data: j } = await db.from("ingestion_jobs").select("case_id").eq("id", job.id).single();
        caseId = j?.case_id ?? null;
      }
      const gate = caseId ? await caseGate(caseId) : ({ ok: false } as const);
      // Clinical cases wait for consent; the kit is generated when a clinician confirms it.
      // A capped/paused practice keeps the case "ready"; the poll retries when allowance returns.
      if (freshAsset && gate.ok && caseId) {
        const k = await generateKitForCase(caseId);
        if (!k.ok && k.code === "cap_reached") await db.from("ingestion_jobs").update({ deferred_reason: "cap_reached" }).eq("id", job.id);
      }
      await step("done");
    }
    return { status: "done" };
  } catch (err) {
    const msg = (err as Error).message.slice(0, 300);
    await db.from("ingestion_jobs").update({ status: "failed", error: msg, next_attempt_at: nextAttemptAt(job.attempts) }).eq("id", job.id).neq("status", "done");
    return { status: "failed", error: msg };
  }
}

/** Once ffmpeg is configured, pick up videos that were parked waiting for it. */
export async function resumeParkedVideos(limit = 10): Promise<number> {
  if (!ffmpegPath()) return 0;
  const { data } = await createAdminClient().from("ingestion_jobs").select("id").eq("status", "new").eq("media_type", "video").eq("deferred_reason", "video_pipeline").limit(limit);
  for (const r of data ?? []) {
    await createAdminClient().from("ingestion_jobs").update({ deferred_reason: null }).eq("id", r.id);
    await dispatch(JOB_EVENTS.processJob, { jobId: r.id });
  }
  return data?.length ?? 0;
}

/** Every enabled mapping of one connection (what a webhook for that account means). */
export async function syncConnection(connectionId: string, trigger: Trigger): Promise<SyncResult> {
  const { data } = await createAdminClient().from("folder_mappings").select("id").eq("connection_id", connectionId).eq("enabled", true);
  return sumResults(await Promise.all((data ?? []).map((r) => syncMapping(r.id, trigger))));
}

/** "Sync now" for a practice: every enabled folder it is mapped to. */
export async function syncPractice(practiceId: string, trigger: Trigger = "force_sync"): Promise<SyncResult> {
  const { data } = await createAdminClient().from("folder_mappings").select("id").eq("practice_id", practiceId).eq("enabled", true);
  const out: SyncResult[] = [];
  for (const r of data ?? []) out.push(await syncMapping(r.id, trigger));
  return sumResults(out);
}

/** 5-minute fallback: every enabled, active, non-sandbox mapping, then due retries. */
export async function pollAll(): Promise<SyncResult & { retried: number; consentExpired: number; cancelsPending: number }> {
  const db = createAdminClient();
  const { data } = await db.from("folder_mappings").select("id, cloud_connections!inner(provider, status)").eq("enabled", true).neq("cloud_connections.provider", "sandbox").eq("cloud_connections.status", "active");
  const out: SyncResult[] = [];
  for (const r of data ?? []) out.push(await syncMapping(r.id, "poll"));
  const retried = (await retryDueJobs()) + (await resumeParkedVideos());
  await generatePendingKits().catch((err) => console.error("pending kits", (err as Error).message));
  // Expired consent gets the same effects as a withdrawal. A failure here fails the run (and its heartbeat).
  const { retryPendingCancels, sweepExpiredConsent } = await import("@/lib/consent");
  const consent = await sweepExpiredConsent();
  const cancels = await retryPendingCancels();
  return { ...sumResults(out), retried, consentExpired: consent.cases, cancelsPending: cancels.failures };
}

export async function retryDueJobs(limit = 25): Promise<number> {
  const { data } = await createAdminClient()
    .from("ingestion_jobs")
    .select("id")
    .eq("status", "failed")
    .lt("attempts", AUTO_RETRIES)
    .lte("next_attempt_at", new Date().toISOString())
    .order("next_attempt_at")
    .limit(limit);
  for (const r of data ?? []) await dispatch(JOB_EVENTS.processJob, { jobId: r.id });
  return data?.length ?? 0;
}

function sumResults(rs: SyncResult[]): SyncResult {
  return rs.reduce<SyncResult>((a, r) => ({ listed: a.listed + r.listed, queued: a.queued + r.queued, videos: a.videos + r.videos, error: a.error ?? r.error }), { listed: 0, queued: 0, videos: 0 });
}

// Without Inngest these run in-process after the response (see lib/jobs.ts).
registerInlineJob(JOB_EVENTS.processJob, async (d) => void (await processJob(String(d.jobId))));
registerInlineJob(JOB_EVENTS.mappingSync, async (d) => void (await syncMapping(String(d.mappingId), (d.trigger as Trigger) ?? "force_sync")));
registerInlineJob(JOB_EVENTS.connectionChanged, async (d) => void (await syncConnection(String(d.connectionId), "webhook")));
