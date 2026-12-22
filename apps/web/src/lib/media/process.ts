import "server-only";
import { createHash } from "node:crypto";
import { applyRecipe, sanitizeImage, thumbnail, UnsupportedImageError, validateRecipe, type EditRecipe } from "@chairside/media";
import { createAdminClient } from "@/lib/supabase/admin";
import { openForPatient, sealForPatient } from "@/lib/vault";
import { detectFaces } from "./face-check";

export type MediaSource = "upload" | "dropbox" | "google_drive" | "onedrive" | "icloud" | "adobe" | "sandbox" | "arc_library" | "ai_generated";
export type MediaKind = "intraoral" | "extraoral" | "smile" | "radiograph" | "other";

export interface IngestInput {
  practiceId: string;
  userId: string;
  bytes: Uint8Array;
  source: MediaSource;
  kind: MediaKind;
  sourceRef?: string | null;
  title?: string | null;
  vaultPatientId?: string | null;
  /** Arc library / AI illustrations: not patients, pre-cleared, carry their licence. */
  illustrative?: { tags: string[]; licence: Record<string, string> };
}

export class IngestError extends Error {}

/**
 * The single ingestion path for every source. Raw bytes never reach storage:
 * EXIF/XMP/IPTC are stripped first. Standard photos go to `clinical-media`;
 * vault photos are encrypted per patient before upload to `clinical-vault`.
 */
export async function ingestImage(input: IngestInput): Promise<{ assetId: string; duplicate: boolean }> {
  let clean;
  try {
    clean = await sanitizeImage(input.bytes);
  } catch (err) {
    throw new IngestError(err instanceof UnsupportedImageError ? err.message : "Couldn't process that image.");
  }
  const sha256 = createHash("sha256").update(clean.bytes).digest("hex");
  const db = createAdminClient();

  const { data: dup } = await db.from("media_assets").select("id").eq("practice_id", input.practiceId).eq("sha256", sha256).is("deleted_at", null).maybeSingle();
  if (dup) return { assetId: dup.id, duplicate: true };

  const assetId = crypto.randomUUID();
  const vault = Boolean(input.vaultPatientId);
  const ext = clean.contentType === "image/png" ? "png" : "jpg";
  const base = vault ? `${input.practiceId}/${input.vaultPatientId}/${assetId}` : `${input.practiceId}/${assetId}`;
  const thumb = await thumbnail(clean.bytes);

  const { error: insertErr } = await db.from("media_assets").insert({
    id: assetId,
    practice_id: input.practiceId,
    created_by: input.userId || null,
    source: input.source,
    source_ref_hash: input.sourceRef ? createHash("sha256").update(`${input.source}:${input.sourceRef}`).digest("hex") : null,
    kind: input.kind,
    title: input.title?.slice(0, 120) ?? null,
    bucket: vault ? "clinical-vault" : "clinical-media",
    vault_patient_id: input.vaultPatientId ?? null,
    width: clean.width,
    height: clean.height,
    bytes: clean.bytes.length,
    sha256,
    metadata_removed: clean.removed,
    anonymisation_status: vault ? "identifiable" : input.illustrative ? "confirmed" : "needs_review",
    illustrative: Boolean(input.illustrative),
    licence: input.illustrative?.licence ?? null,
    tags: input.illustrative?.tags ?? [],
    status: "processing",
  });
  if (insertErr) throw new IngestError(insertErr.message);

  try {
    if (vault) {
      const pid = input.vaultPatientId!;
      const [orig, th] = await Promise.all([
        sealForPatient(input.practiceId, pid, assetId, clean.bytes),
        sealForPatient(input.practiceId, pid, `${assetId}:thumb`, thumb),
      ]);
      await upload(db, "clinical-vault", `${base}.bin`, orig, "application/octet-stream");
      await upload(db, "clinical-vault", `${base}-thumb.bin`, th, "application/octet-stream");
      await db.from("media_assets").update({ original_path: `${base}.bin`, thumb_path: `${base}-thumb.bin`, status: "ready" }).eq("id", assetId);
    } else {
      await upload(db, "clinical-media", `${base}.${ext}`, clean.bytes, clean.contentType);
      await upload(db, "clinical-media", `${base}-thumb.jpg`, thumb, "image/jpeg");
      await db.from("media_assets").update({ original_path: `${base}.${ext}`, thumb_path: `${base}-thumb.jpg`, status: "ready" }).eq("id", assetId);
    }
  } catch (err) {
    await db.from("media_assets").update({ status: "failed", error: (err as Error).message.slice(0, 300) }).eq("id", assetId);
    throw new IngestError("Storage upload failed.");
  }
  return { assetId, duplicate: false };
}

async function upload(db: ReturnType<typeof createAdminClient>, bucket: string, path: string, bytes: Uint8Array, contentType: string) {
  const { error } = await db.storage.from(bucket).upload(path, bytes, { contentType, upsert: true });
  if (error) throw new Error(`${bucket}: ${error.message}`);
}

/** Read and (for vault assets) decrypt an asset's original or thumbnail. Caller must have authorised. */
export async function readAsset(assetId: string, variant: "original" | "edited" | "thumb"): Promise<{ bytes: Buffer; contentType: string } | null> {
  const db = createAdminClient();
  const { data: a } = await db
    .from("media_assets")
    .select("id, practice_id, bucket, vault_patient_id, original_path, edited_path, thumb_path, status")
    .eq("id", assetId)
    .maybeSingle();
  if (!a || a.status !== "ready") return null;
  const path = variant === "original" ? a.original_path : variant === "thumb" ? a.thumb_path : a.edited_path ?? a.original_path;
  if (!path) return null;
  const { data: blob } = await db.storage.from(a.bucket).download(path);
  if (!blob) return null;
  const raw = Buffer.from(await blob.arrayBuffer());
  if (a.bucket === "clinical-vault") {
    const aad = variant === "thumb" ? `${a.id}:thumb` : variant === "edited" && a.edited_path ? `${a.id}:edited` : a.id;
    return { bytes: await openForPatient(a.practice_id, a.vault_patient_id!, aad, raw), contentType: "image/jpeg" };
  }
  return { bytes: raw, contentType: path.endsWith(".png") ? "image/png" : "image/jpeg" };
}

/** Render an edit recipe from the sanitised original; resets anonymisation review for standard assets. */
export async function saveEdit(assetId: string, rawRecipe: unknown): Promise<{ faces: number | null }> {
  const recipe: EditRecipe = validateRecipe(rawRecipe);
  const db = createAdminClient();
  const { data: a } = await db.from("media_assets").select("id, practice_id, bucket, vault_patient_id").eq("id", assetId).single();
  const original = await readAsset(assetId, "original");
  if (!a || !original) throw new IngestError("Original not available.");

  const edited = await applyRecipe(original.bytes, recipe);
  const thumb = await thumbnail(edited.bytes);
  const stamp = Date.now();

  if (a.bucket === "clinical-vault") {
    const base = `${a.practice_id}/${a.vault_patient_id}/${a.id}`;
    await upload(db, "clinical-vault", `${base}-edited.bin`, await sealForPatient(a.practice_id, a.vault_patient_id!, `${a.id}:edited`, edited.bytes), "application/octet-stream");
    await upload(db, "clinical-vault", `${base}-thumb.bin`, await sealForPatient(a.practice_id, a.vault_patient_id!, `${a.id}:thumb`, thumb), "application/octet-stream");
    await db.from("media_assets").update({ edited_path: `${base}-edited.bin`, edit_recipe: recipe, width: edited.width, height: edited.height }).eq("id", a.id);
    return { faces: null };
  }

  const base = `${a.practice_id}/${a.id}`;
  await upload(db, "clinical-media", `${base}-edited-${stamp}.jpg`, edited.bytes, "image/jpeg");
  await upload(db, "clinical-media", `${base}-thumb.jpg`, thumb, "image/jpeg");
  const face = await detectFaces(edited.bytes, a.practice_id);
  await db
    .from("media_assets")
    .update({
      edited_path: `${base}-edited-${stamp}.jpg`,
      edit_recipe: recipe,
      width: edited.width,
      height: edited.height,
      face_check: face,
      anonymisation_status: "needs_review",
      anonymised_by: null,
      anonymised_at: null,
    })
    .eq("id", a.id);
  return { faces: face.faces };
}
