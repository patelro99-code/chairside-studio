"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/auth";
import { browseFolders, CloudError, mapFolder, removeMapping, revokeConnection, setMappingEnabled } from "@/lib/cloud";
import { processJob, syncConnection, syncMapping } from "@/lib/ingest";
import { ensurePush, stopPush } from "@/lib/push";
import { createAdminClient } from "@/lib/supabase/admin";

export interface Result {
  ok: boolean;
  message: string;
}

const id = z.uuid();
const fail = (err: unknown): Result => ({ ok: false, message: err instanceof CloudError || err instanceof Error ? err.message : "Something went wrong." });

export async function browse(connectionId: string, parentId: string | null): Promise<{ ok: boolean; message?: string; folders: Array<{ id: string; name: string }> }> {
  await requireSuperAdmin();
  try {
    const folders = await browseFolders(id.parse(connectionId), parentId ? z.string().min(1).max(500).parse(parentId) : null);
    return { ok: true, folders: folders.slice(0, 200) };
  } catch (err) {
    return { ...fail(err), folders: [] };
  }
}

const mapSchema = z.object({
  connectionId: id,
  practiceId: id,
  folderId: z.string().min(1).max(500),
  folderName: z.string().min(1).max(300),
  purpose: z.enum(["clinical_cases", "team_lifestyle", "mixed"]),
});

export async function map(input: z.input<typeof mapSchema>): Promise<Result> {
  const admin = await requireSuperAdmin();
  const p = mapSchema.safeParse(input);
  if (!p.success) return { ok: false, message: "Choose a folder and a practice." };
  try {
    await mapFolder({ ...p.data, mappedBy: admin.id });
  } catch (err) {
    return fail(err);
  }
  // Turn on instant updates for the account (falls back to polling on any error).
  await ensurePush(p.data.connectionId);
  revalidatePath("/admin/storage");
  const { data } = await createAdminClient().from("practices").select("name").eq("id", p.data.practiceId).single();
  return { ok: true, message: `Mapped ${p.data.folderName} to ${data?.name ?? "the practice"}. New photos there will flow in automatically.` };
}

export async function toggleMapping(mappingId: string, enabled: boolean): Promise<Result> {
  await requireSuperAdmin();
  try {
    await setMappingEnabled(id.parse(mappingId), enabled);
  } catch (err) {
    return fail(err);
  }
  revalidatePath("/admin/storage");
  return { ok: true, message: enabled ? "Resumed." : "Paused." };
}

export async function unmap(mappingId: string): Promise<Result> {
  await requireSuperAdmin();
  await removeMapping(id.parse(mappingId));
  revalidatePath("/admin/storage");
  return { ok: true, message: "Folder unmapped. Photos already imported stay put." };
}

export async function disconnect(connectionId: string): Promise<Result> {
  await requireSuperAdmin();
  await stopPush(id.parse(connectionId));
  await revokeConnection(connectionId);
  revalidatePath("/admin/storage");
  return { ok: true, message: "Disconnected. Its folders are paused." };
}

const syncMsg = (r: { queued: number; videos: number; error?: string }): Result =>
  r.error
    ? { ok: false, message: r.error }
    : { ok: true, message: r.queued ? `${r.queued} new file${r.queued === 1 ? "" : "s"} queued${r.videos ? ` (${r.videos} video${r.videos === 1 ? "" : "s"} held for the video pipeline)` : ""}.` : "Up to date: nothing new." };

export async function forceSync(mappingId: string): Promise<Result> {
  await requireSuperAdmin();
  const r = await syncMapping(id.parse(mappingId), "force_sync");
  revalidatePath("/admin/storage");
  return syncMsg(r);
}

export async function forceSyncConnection(connectionId: string): Promise<Result> {
  await requireSuperAdmin();
  const r = await syncConnection(id.parse(connectionId), "force_sync");
  revalidatePath("/admin/storage");
  return syncMsg(r);
}

export async function refreshPush(connectionId: string): Promise<Result> {
  await requireSuperAdmin();
  const r = await ensurePush(id.parse(connectionId), { force: true });
  revalidatePath("/admin/storage");
  const label: Record<string, string> = { live: "Instant updates are on.", polling_only: "Instant updates aren't available for this account; it's checked every 5 minutes.", off: "Account inactive." };
  return r.status === "error" ? { ok: false, message: r.error ?? "Couldn't turn on instant updates." } : { ok: true, message: label[r.status] ?? r.status };
}

export async function retryJob(jobId: string): Promise<Result> {
  await requireSuperAdmin();
  const r = await processJob(id.parse(jobId), { manual: true });
  return r.status === "done" ? { ok: true, message: "Done." } : r.status === "busy" ? { ok: true, message: "Already retrying." } : { ok: false, message: r.error ?? `Now ${r.status}.` };
}

export interface FeedRow {
  id: string;
  at: string;
  practice: string;
  folder: string | null;
  ref: string;
  trigger: string;
  provider: string;
  mediaType: "photo" | "video";
  capture: string;
  sizeBytes: number | null;
  hint: string | null;
  status: string;
  attempts: number;
  error: string | null;
  deferred: string | null;
  enhancement: string;
  caseType: string | null;
  classifiedBy: string | null;
  confidence: number | null;
  stage: string | null;
  caseStatus: string | null;
}

const feedSchema = z.object({
  status: z.enum(["all", "active", "failed", "done", "deferred", "consent"]).default("all"),
  practiceId: z.uuid().nullable().default(null),
});

export async function feed(filter: z.input<typeof feedSchema> = {}): Promise<FeedRow[]> {
  await requireSuperAdmin();
  const f = feedSchema.parse(filter);
  let q = createAdminClient().from("ingestion_feed").select("*").order("created_at", { ascending: false }).limit(60);
  if (f.practiceId) q = q.eq("practice_id", f.practiceId);
  if (f.status === "failed") q = q.eq("status", "failed");
  if (f.status === "done") q = q.eq("status", "done");
  if (f.status === "active") q = q.in("status", ["new", "cleaned", "classified", "paired"]).is("deferred_reason", null);
  if (f.status === "deferred") q = q.not("deferred_reason", "is", null);
  if (f.status === "consent") q = q.eq("case_status", "needs_consent");
  const { data } = await q;
  return (data ?? []).map((r) => ({
    id: r.id,
    at: r.updated_at,
    practice: r.practice_name,
    folder: r.folder_name,
    ref: r.ref_short,
    trigger: r.trigger,
    provider: r.provider,
    mediaType: r.media_type,
    capture: r.capture_source,
    sizeBytes: r.size_bytes,
    hint: r.hint_category,
    status: r.status,
    attempts: r.attempts,
    error: r.error,
    deferred: r.deferred_reason,
    enhancement: r.enhancement_status,
    caseType: r.classified_type,
    classifiedBy: r.classified_by,
    confidence: r.classification_confidence === null ? null : Number(r.classification_confidence),
    stage: r.stage,
    caseStatus: r.case_status,
  }));
}

export async function simulateArrival(mappingId: string): Promise<Result> {
  const admin = await requireSuperAdmin();
  const { data } = await createAdminClient().from("folder_mappings").select("practice_id").eq("id", id.parse(mappingId)).single();
  if (!data) return { ok: false, message: "Mapping not found." };
  const { simulateDrop } = await import("@/lib/watch");
  await simulateDrop(data.practice_id, admin.id);
  return { ok: true, message: "A sample before/after pair arrived, was classified, paired and polished, and is waiting for consent in that practice's Studio." };
}
