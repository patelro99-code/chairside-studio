import "server-only";
import { polishPhoto, type CaptureSource, type PolishRecipe } from "@chairside/media";
import { readAsset } from "@/lib/media/process";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Studio polish as a separate derivative. Input is the photo as the clinician last left it
 * (crop + redactions applied), never the raw upload; output goes to derived/, and the scrubbed
 * baseline is never written to. Identifiable (vault) photos are not polished, so nothing
 * unencrypted is ever made from them.
 */
export type PolishOutcome = "done" | "skipped_locked" | "not_needed" | "failed";

export async function polishAsset(assetId: string, captureSource: CaptureSource = "unknown"): Promise<{ outcome: PolishOutcome; recipe?: PolishRecipe; error?: string }> {
  const db = createAdminClient();
  const { data: a } = await db.from("media_assets").select("id, practice_id, bucket, clinical_lock, status").eq("id", assetId).maybeSingle();
  if (!a || a.status !== "ready") return { outcome: "failed", error: "Photo not ready" };
  if (a.bucket === "clinical-vault") return { outcome: "not_needed" };
  try {
    const src = await readAsset(assetId, "edited");
    if (!src) return { outcome: "failed", error: "Photo not found" };
    const r = await polishPhoto(src.bytes, { locked: a.clinical_lock, captureSource });
    const path = `${a.practice_id}/derived/${assetId}/polished-${Date.now()}.jpg`;
    const up = await db.storage.from("clinical-media").upload(path, r.bytes, { contentType: "image/jpeg", upsert: false });
    if (up.error) throw new Error(up.error.message);
    await db.from("media_derivatives").update({ superseded_at: new Date().toISOString() }).eq("asset_id", assetId).eq("kind", "polished").is("superseded_at", null);
    const { error } = await db.from("media_derivatives").insert({ practice_id: a.practice_id, asset_id: assetId, kind: "polished", storage_path: path, width: r.width, height: r.height, bytes: r.bytes.length, recipe: r.recipe });
    if (error) throw new Error(error.message);
    return { outcome: a.clinical_lock ? "skipped_locked" : "done", recipe: r.recipe };
  } catch (err) {
    return { outcome: "failed", error: (err as Error).message.slice(0, 300) };
  }
}

/**
 * The best current image for rendering: the practice's own look or AI edit (non-clinical photos only),
 * else the automatic polish, else the framed photo.
 */
export async function readBestImage(assetId: string): Promise<{ bytes: Buffer; contentType: string } | null> {
  const db = createAdminClient();
  for (const kind of ["styled", "ai_edit"] as const) {
    const { data: s } = await db.from("media_derivatives").select("storage_path").eq("asset_id", assetId).eq("kind", kind).is("superseded_at", null).maybeSingle();
    if (s?.storage_path) {
      const { data: blob } = await db.storage.from("clinical-media").download(s.storage_path as string);
      if (blob) return { bytes: Buffer.from(await blob.arrayBuffer()), contentType: blob.type || "image/jpeg" };
    }
  }
  const { data: d } = await db.from("media_derivatives").select("storage_path").eq("asset_id", assetId).eq("kind", "polished").is("superseded_at", null).maybeSingle();
  if (d?.storage_path) {
    const { data: blob } = await db.storage.from("clinical-media").download(d.storage_path);
    if (blob) return { bytes: Buffer.from(await blob.arrayBuffer()), contentType: "image/jpeg" };
  }
  return readAsset(assetId, "edited");
}
