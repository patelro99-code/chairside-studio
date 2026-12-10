import "server-only";
import { CATEGORIES, LIBRARY, suggestWatchFolders, tagsFromName, type Category } from "@chairside/content";
import { DEFAULT_WATCH_FOLDER, sampleImage, watchOps, type ProviderKey } from "@chairside/media";
import { runAutopilotForAsset } from "@/lib/autopilot";
import { connectionToken, mapFolder, registerPracticeConnection, sandboxConnection } from "@/lib/cloud";
import { accessToken, source } from "@/lib/media/connections";
import { pollAll, refHash, syncPractice } from "@/lib/ingest";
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

/** Demo: behaves exactly as if a clinician dropped a (synthetic) photo into the Watch Folder. */
export async function simulateDrop(practiceId: string, userId: string, category?: Category): Promise<string> {
  const cat = category ?? CATEGORIES[Math.floor(Math.random() * CATEGORIES.length)];
  const stamp = new Date().toISOString().replace(/[:.]/g, "").slice(0, 15);
  const bytes = await sampleImage(SAMPLE_COLOURS[Math.floor(Math.random() * SAMPLE_COLOURS.length)], `${LIBRARY[cat].label} ${stamp}`, true);
  const db = createAdminClient();
  const r = await ingestImage({ practiceId, userId, bytes, source: "sandbox", kind: "intraoral", sourceRef: `simulated-${stamp}`, title: `Sample: ${LIBRARY[cat].label}` });
  const { data: mapping } = await db.from("folder_mappings").select("id, cloud_connections!inner(provider)").eq("practice_id", practiceId).eq("cloud_connections.provider", "sandbox").maybeSingle();
  const { data: job } = await db
    .from("ingestion_jobs")
    .insert({ practice_id: practiceId, mapping_id: mapping?.id ?? null, provider: "sandbox", trigger: "sandbox", remote_ref_hash: refHash("sandbox", `simulated-${stamp}-${Math.random()}`), asset_id: r.assetId, status: "new", media_type: "photo", capture_source: "mobile", hint_category: cat, hint_tags: [cat], enhancement_status: "queued" })
    .select("id")
    .single();
  for (const status of ["cleaned", "classified", "paired"]) await db.from("ingestion_jobs").update({ status }).eq("id", job!.id);
  const batch = await runAutopilotForAsset({ practiceId, assetId: r.assetId, source: "sandbox", category: cat, userId });
  await db.from("ingestion_jobs").update({ status: "done" }).eq("id", job!.id);
  return batch;
}
