import "server-only";
import { createHash } from "node:crypto";
import { CATEGORIES, classifyTopic, isWatchableImage, LIBRARY, suggestWatchFolders, tagsFromName, type Category } from "@chairside/content";
import { DEFAULT_WATCH_FOLDER, sampleImage, watchOps, type ProviderKey } from "@chairside/media";
import { runAutopilotForAsset } from "@/lib/autopilot";
import { connectionToken, mapFolder, registerPracticeConnection, sandboxConnection } from "@/lib/cloud";
import { accessToken, source } from "@/lib/media/connections";
import { ingestImage } from "@/lib/media/process";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Zero-touch Watch Folder. One designated folder per practice; the sync job
 * lists only that folder (cursor-based), imports each new image once, strips
 * metadata, and hands it to the autopilot pipeline.
 */
const refHash = (provider: string, id: string) => createHash("sha256").update(`${provider}:${id}`).digest("hex");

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
  return folder;
}

interface MappingRow {
  id: string;
  practice_id: string;
  connection_id: string;
  folder_id: string;
  sync_cursor: string | null;
  file_count: number;
  mapped_by: string | null;
  cloud_connections: { connected_by: string | null } | null;
}

type Trigger = "poll" | "force_sync" | "webhook";

/** Sync one mapped folder: each new file becomes one idempotent ingestion job. */
export async function syncMapping(mappingId: string, trigger: Trigger = "poll", max = 10): Promise<{ imported: number; error?: string }> {
  const db = createAdminClient();
  const { data } = await db
    .from("folder_mappings")
    .select("id, practice_id, connection_id, folder_id, sync_cursor, file_count, mapped_by, cloud_connections(connected_by)")
    .eq("id", mappingId)
    .eq("enabled", true)
    .maybeSingle();
  const m = data as unknown as MappingRow | null;
  if (!m) return { imported: 0 };
  const now = () => new Date().toISOString();
  try {
    const { token, provider, live } = await connectionToken(m.connection_id);
    if (provider === "sandbox") {
      await db.from("folder_mappings").update({ last_polled_at: now(), last_synced_at: now(), last_error: null }).eq("id", m.id);
      return { imported: 0 };
    }
    const uploader = m.cloud_connections?.connected_by ?? m.mapped_by;
    if (!uploader) throw new Error("No user is linked to this cloud account.");
    const { source: src } = source(provider);
    const { files, cursor } = await watchOps(provider, live).listNewFiles(token, m.folder_id, m.sync_cursor);
    let imported = 0;
    for (const file of files) {
      if (imported >= max) break;
      if (!isWatchableImage(file.name, file.size)) continue;
      const hash = refHash(provider, file.id);
      const { data: job } = await db
        .from("ingestion_jobs")
        .upsert({ practice_id: m.practice_id, mapping_id: m.id, provider, trigger, remote_ref_hash: hash }, { onConflict: "practice_id,remote_ref_hash", ignoreDuplicates: true })
        .select("id")
        .maybeSingle();
      if (!job) continue; // already ingested (webhook and poll can both see a file)
      const step = (status: string, extra: Record<string, unknown> = {}) => db.from("ingestion_jobs").update({ status, ...extra }).eq("id", job.id);
      try {
        const dl = await src.download(token, file.id);
        const r = await ingestImage({ practiceId: m.practice_id, userId: uploader, bytes: dl.bytes, source: provider, kind: "intraoral", sourceRef: file.id, title: null });
        await step("cleaned", { asset_id: r.assetId });
        // Classify by name for now (vision classification lands in Phase 3). The name itself is never stored.
        const cat = classifyTopic(file.name);
        await db.from("media_assets").update({ tags: tagsFromName(file.name), title: `${LIBRARY[cat].label} photo`, kind: cat === "orthodontics" || cat === "bonding" || cat === "whitening" ? "smile" : "intraoral" }).eq("id", r.assetId);
        await step("classified");
        await step("paired");
        if (!r.duplicate) await runAutopilotForAsset({ practiceId: m.practice_id, assetId: r.assetId, source: "watch_folder", category: cat, userId: null });
        await step("done");
        imported++;
      } catch (err) {
        await step("failed", { error: (err as Error).message.slice(0, 300) });
      }
    }
    await db
      .from("folder_mappings")
      .update({ sync_cursor: cursor, last_polled_at: now(), last_synced_at: now(), last_error: null, file_count: m.file_count + imported })
      .eq("id", m.id);
    return { imported };
  } catch (err) {
    const msg = (err as Error).message.slice(0, 300);
    await db.from("folder_mappings").update({ last_error: msg, last_polled_at: now() }).eq("id", m.id);
    return { imported: 0, error: msg };
  }
}

/** "Sync now" for a practice: every enabled folder it is mapped to. */
export async function syncWatchFolder(practiceId: string, max = 10): Promise<{ imported: number; error?: string }> {
  const { data } = await createAdminClient().from("folder_mappings").select("id").eq("practice_id", practiceId).eq("enabled", true);
  let imported = 0;
  let error: string | undefined;
  for (const r of data ?? []) {
    const x = await syncMapping(r.id, "force_sync", max);
    imported += x.imported;
    error ??= x.error;
  }
  return { imported, error };
}

/** Cron fallback: every enabled, non-sandbox mapping. */
export async function syncAllWatchFolders(): Promise<number> {
  const { data } = await createAdminClient().from("folder_mappings").select("id, cloud_connections!inner(provider, status)").eq("enabled", true).neq("cloud_connections.provider", "sandbox").eq("cloud_connections.status", "active");
  let n = 0;
  for (const r of data ?? []) n += (await syncMapping(r.id, "poll")).imported;
  return n;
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
    .insert({ practice_id: practiceId, mapping_id: mapping?.id ?? null, provider: "sandbox", trigger: "sandbox", remote_ref_hash: refHash("sandbox", `simulated-${stamp}-${Math.random()}`), asset_id: r.assetId, status: "new" })
    .select("id")
    .single();
  for (const status of ["cleaned", "classified", "paired"]) await db.from("ingestion_jobs").update({ status }).eq("id", job!.id);
  const batch = await runAutopilotForAsset({ practiceId, assetId: r.assetId, source: "sandbox", category: cat, userId });
  await db.from("ingestion_jobs").update({ status: "done" }).eq("id", job!.id);
  return batch;
}
