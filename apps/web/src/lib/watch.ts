import "server-only";
import { createHash } from "node:crypto";
import { CATEGORIES, classifyTopic, isWatchableImage, LIBRARY, suggestWatchFolders, tagsFromName, type Category } from "@chairside/content";
import { DEFAULT_WATCH_FOLDER, sampleImage, watchOps, type ProviderKey } from "@chairside/media";
import { runAutopilotForAsset } from "@/lib/autopilot";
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

export async function setWatchFolder(p: { practiceId: string; userId: string; provider: ProviderKey; create: boolean; auto?: boolean; folderId?: string; folderName?: string }) {
  const { live } = source(p.provider);
  const token = await accessToken(p.practiceId, p.userId, p.provider);
  if (!token) throw new Error("Connect your cloud account first.");
  const ops = watchOps(p.provider, live);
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
  // Start the cursor "now" so existing files aren't bulk-imported; only new drops are.
  const first = await ops.listNewFiles(token, folder.id, null);
  const { error } = await createAdminClient()
    .from("practice_watch_folders")
    .upsert({
      practice_id: p.practiceId,
      provider: live ? p.provider : "sandbox",
      connection_user_id: p.userId,
      folder_id: folder.id,
      folder_name: folder.name,
      enabled: true,
      sync_cursor: first.cursor ?? new Date().toISOString(),
      last_synced_at: new Date().toISOString(),
      last_error: null,
      created_by: p.userId,
      auto_detected: Boolean(p.auto),
    });
  if (error) throw new Error(error.message);
  return folder;
}

export async function syncWatchFolder(practiceId: string, max = 10): Promise<{ imported: number; error?: string }> {
  const db = createAdminClient();
  const { data: wf } = await db.from("practice_watch_folders").select("*").eq("practice_id", practiceId).eq("enabled", true).maybeSingle();
  if (!wf || wf.provider === "sandbox" || !wf.connection_user_id) return { imported: 0 };
  const provider = wf.provider as ProviderKey;
  try {
    const token = await accessToken(practiceId, wf.connection_user_id, provider);
    if (!token) throw new Error("Cloud connection expired: reconnect in Practice Setup.");
    const { source: src, live } = source(provider);
    const { files, cursor } = await watchOps(provider, live).listNewFiles(token, wf.folder_id, wf.sync_cursor);
    let imported = 0;
    for (const file of files) {
      if (imported >= max) break;
      if (!isWatchableImage(file.name, file.size)) continue;
      const hash = refHash(provider, file.id);
      const { error: dup } = await db.from("watch_imports").insert({ practice_id: practiceId, provider, remote_ref_hash: hash, status: "imported" });
      if (dup) continue; // already imported
      try {
        const dl = await src.download(token, file.id);
        const r = await ingestImage({ practiceId, userId: wf.connection_user_id, bytes: dl.bytes, source: provider, kind: "intraoral", sourceRef: file.id, title: null });
        await db.from("watch_imports").update({ asset_id: r.assetId }).eq("practice_id", practiceId).eq("remote_ref_hash", hash);
        // Auto-tag by treatment from the file name (the name itself is never stored).
        const tags = tagsFromName(file.name);
        const cat = classifyTopic(file.name);
        await db.from("media_assets").update({ tags, title: `${LIBRARY[cat].label} photo`, kind: cat === "orthodontics" || cat === "bonding" || cat === "whitening" ? "smile" : "intraoral" }).eq("id", r.assetId);
        if (!r.duplicate) await runAutopilotForAsset({ practiceId, assetId: r.assetId, source: "watch_folder", category: classifyTopic(file.name), userId: null });
        imported++;
      } catch (err) {
        await db.from("watch_imports").update({ status: "failed", error: (err as Error).message.slice(0, 300) }).eq("practice_id", practiceId).eq("remote_ref_hash", hash);
      }
    }
    await db.from("practice_watch_folders").update({ sync_cursor: cursor, last_synced_at: new Date().toISOString(), last_error: null }).eq("practice_id", practiceId);
    return { imported };
  } catch (err) {
    const msg = (err as Error).message.slice(0, 300);
    await db.from("practice_watch_folders").update({ last_error: msg, last_synced_at: new Date().toISOString() }).eq("practice_id", practiceId);
    return { imported: 0, error: msg };
  }
}

export async function syncAllWatchFolders(): Promise<number> {
  const { data } = await createAdminClient().from("practice_watch_folders").select("practice_id").eq("enabled", true).neq("provider", "sandbox");
  let n = 0;
  for (const r of data ?? []) n += (await syncWatchFolder(r.practice_id)).imported;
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
  await db.from("watch_imports").insert({ practice_id: practiceId, provider: "sandbox", remote_ref_hash: refHash("sandbox", `simulated-${stamp}-${Math.random()}`), asset_id: r.assetId, status: "imported" });
  return runAutopilotForAsset({ practiceId, assetId: r.assetId, source: "sandbox", category: cat, userId });
}
