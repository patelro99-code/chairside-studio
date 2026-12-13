import "server-only";
import { LIBRARY, suggestWatchFolders, type Category } from "@chairside/content";
import { DEFAULT_WATCH_FOLDER, sampleImage, watchOps, type ProviderKey } from "@chairside/media";
import { connectionToken, mapFolder, registerPracticeConnection, sandboxConnection } from "@/lib/cloud";
import { accessToken, source } from "@/lib/media/connections";
import { pollAll, processJob, refHash, syncPractice } from "@/lib/ingest";
import { ensurePush } from "@/lib/push";
import { ingestImage } from "@/lib/media/process";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Zero-touch Watch Folder. One designated folder per practice; the sync job
 * lists only that folder (cursor-based), imports each new image once, strips
 * metadata, and hands it to the autopilot pipeline.
 */

export async function folderChoices(practiceId: string, userId: string, provider: ProviderKey) {
  const token = await accessToken(practiceId, userId, provider);
  if (!token) return null;
  return watchOps(provider, source(provider).live).listTopFolders(token);
}

/** The practice's own cloud connection for this provider (sandbox when the provider isn't live). */
async function practiceConnection(practiceId: string, userId: string, provider: ProviderKey): Promise<string> {
  if (!source(provider).live) return sandboxConnection(practiceId);
  const id = await registerPracticeConnection(practiceId, userId, provider);
  if (!id) throw new Error("Connect your cloud account first.");
  return id;
}

/** Practice-side setup ("Find photo folder"): picks or creates the folder and maps it. */
export async function setWatchFolder(p: { practiceId: string; userId: string; provider: ProviderKey; create: boolean; auto?: boolean; folderId?: string; folderName?: string }) {
  const connectionId = await practiceConnection(p.practiceId, p.userId, p.provider);
  const { token, provider, live } = await connectionToken(connectionId);
  const ops = watchOps(provider === "sandbox" ? "dropbox" : provider, live);
  let folder = p.create ? await ops.createFolder(token, DEFAULT_WATCH_FOLDER) : null;
  // Auto-detect: pick the most likely clinical-photo folder, or create the default one.
  if (!folder && p.auto) {
    folder = suggestWatchFolders(await ops.listTopFolders(token))[0] ?? (await ops.createFolder(token, DEFAULT_WATCH_FOLDER));
  }
  if (!folder) {
    const all = await ops.listTopFolders(token);
    folder = all.find((f) => f.id === p.folderId) ?? null;
    if (!folder) throw new Error("Choose a folder from the list.");
  }
  await mapFolder({ connectionId, practiceId: p.practiceId, folderId: folder.id, folderName: folder.name, mappedBy: p.userId, auto: Boolean(p.auto) });
  await ensurePush(connectionId);
  return folder;
}

/** Kept for existing callers: syncing now lives in lib/ingest.ts. */
export async function syncWatchFolder(practiceId: string): Promise<{ imported: number; error?: string }> {
  const r = await syncPractice(practiceId, "force_sync");
  return { imported: r.queued, error: r.error };
}

export async function syncAllWatchFolders(): Promise<number> {
  return (await pollAll()).queued;
}

const SAMPLE_COLOURS = ["#C9A27E", "#E8D6C4", "#B85C5C", "#D9B8A0", "#9E6B5A", "#F2EFEA"];

const SAMPLE_TYPES: Array<{ type: "bonding" | "invisalign" | "full_arch" | "hygiene"; cat: Category }> = [
  { type: "bonding", cat: "bonding" },
  { type: "invisalign", cat: "orthodontics" },
  { type: "full_arch", cat: "implants" },
  { type: "hygiene", cat: "hygiene" },
];

/**
 * Demo: behaves as if a clinician dropped a before/after pair (synthetic images) into a mapped
 * folder. Both go through the real pipeline from "cleaned": classification, pairing (photos get
 * locked), polish, and the consent gate, so the case waits in the Studio's consent queue.
 */
export async function simulateDrop(practiceId: string, userId: string, category?: Category): Promise<string | null> {
  const pick = SAMPLE_TYPES.find((t) => t.cat === category) ?? SAMPLE_TYPES[Math.floor(Math.random() * SAMPLE_TYPES.length)];
  const stamp = new Date().toISOString().replace(/[:.]/g, "").slice(0, 15);
  const caseRef = `case-${Math.floor(Math.random() * 90000) + 10000}`;
  const db = createAdminClient();
  const { data: mapping } = await db.from("folder_mappings").select("id, cloud_connections!inner(provider)").eq("practice_id", practiceId).eq("cloud_connections.provider", "sandbox").maybeSingle();
  const jobs: string[] = [];
  for (const [i, stage] of (["before", "after"] as const).entries()) {
    const bytes = await sampleImage(SAMPLE_COLOURS[(i * 3 + stamp.length) % SAMPLE_COLOURS.length], `${LIBRARY[pick.cat].label} ${stage}`, true);
    const r = await ingestImage({ practiceId, userId, bytes, source: "sandbox", kind: "intraoral", sourceRef: `simulated-${stamp}-${stage}`, title: null });
    const { data: job, error } = await db
      .from("ingestion_jobs")
      .insert({
        practice_id: practiceId,
        mapping_id: mapping?.id ?? null,
        provider: "sandbox",
        trigger: "sandbox",
        remote_ref_hash: refHash("sandbox", `simulated-${stamp}-${stage}-${Math.random()}`),
        asset_id: r.assetId,
        status: "new",
        media_type: "photo",
        capture_source: "mobile",
        hint_category: pick.cat,
        hint_tags: [pick.cat, stage],
        name_case_type: pick.type,
        name_confidence: 0.85,
        stage,
        case_ref: caseRef,
        captured_at: new Date(Date.now() - (stage === "before" ? 120 : 1) * 86_400_000).toISOString(),
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    await db.from("ingestion_jobs").update({ status: "cleaned", enhancement_status: "queued" }).eq("id", job.id);
    jobs.push(job.id);
  }
  for (const id of jobs) await processJob(id);
  const { data: j } = await db.from("ingestion_jobs").select("case_id").eq("id", jobs[0]).single();
  return j?.case_id ?? null;
}
