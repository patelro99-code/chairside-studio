"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { accessToken, isProvider, source } from "@/lib/media/connections";
import { ingestImage, IngestError, saveEdit, type MediaKind } from "@/lib/media/process";
import { requirePracticeRole } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const CLINICAL = ["owner", "clinician"] as const;
const kindSchema = z.enum(["intraoral", "extraoral", "smile", "radiograph", "other"]);

export type MediaResult = { ok: boolean; message: string; assetIds?: string[] };

async function assertVaultPatient(practiceId: string, patientId: string | null | undefined) {
  if (!patientId) return null;
  const { data } = await createAdminClient().from("vault_patients").select("id").eq("id", patientId).eq("practice_id", practiceId).is("shredded_at", null).maybeSingle();
  if (!data) throw new IngestError("Vault patient not found.");
  return patientId;
}

/** Browser uploaded raw files to clinical-inbox/{practiceId}/…; sanitise them and remove the raw copies. */
export async function processUploads(practiceId: string, input: { paths: string[]; kind: MediaKind; vaultPatientId?: string | null }): Promise<MediaResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CLINICAL]);
  const kind = kindSchema.parse(input.kind);
  const paths = z.array(z.string().regex(/^[0-9a-f-]{36}\/[\w.-]{1,200}$/)).max(50).parse(input.paths);
  if (paths.some((p) => !p.startsWith(`${practiceId}/`))) return { ok: false, message: "Invalid upload path." };

  const db = createAdminClient();
  const ids: string[] = [];
  const errors: string[] = [];
  try {
    const vaultPatientId = await assertVaultPatient(practiceId, input.vaultPatientId);
    for (const path of paths) {
      const { data: blob } = await db.storage.from("clinical-inbox").download(path);
      try {
        if (!blob) throw new IngestError("Upload not found.");
        const r = await ingestImage({ practiceId, userId, bytes: new Uint8Array(await blob.arrayBuffer()), source: "upload", kind, vaultPatientId });
        ids.push(r.assetId);
      } catch (err) {
        errors.push(err instanceof IngestError ? err.message : "Processing failed.");
      } finally {
        await db.storage.from("clinical-inbox").remove([path]);
      }
    }
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
  revalidatePath(`/app/${practiceId}/media`);
  return {
    ok: errors.length === 0,
    assetIds: ids,
    message: `${ids.length} photo${ids.length === 1 ? "" : "s"} added, metadata removed.${errors.length ? ` ${errors.length} failed: ${[...new Set(errors)].join(" ")}` : ""}`,
  };
}

export async function importFromProvider(
  practiceId: string,
  provider: string,
  input: { ids: string[]; kind: MediaKind; vaultPatientId?: string | null },
): Promise<MediaResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CLINICAL]);
  if (!isProvider(provider)) return { ok: false, message: "Unknown source." };
  const ids = z.array(z.string().min(1).max(300)).min(1).max(25).parse(input.ids);
  const kind = kindSchema.parse(input.kind);
  const token = await accessToken(practiceId, userId, provider);
  if (!token) return { ok: false, message: "Please reconnect this source." };
  const { source: src, live } = source(provider);
  const added: string[] = [];
  let failed = 0;
  try {
    const vaultPatientId = await assertVaultPatient(practiceId, input.vaultPatientId);
    for (const id of ids) {
      try {
        const file = await src.download(token, id);
        const r = await ingestImage({ practiceId, userId, bytes: file.bytes, source: live ? provider : "sandbox", sourceRef: id, kind, vaultPatientId });
        added.push(r.assetId);
      } catch {
        failed += 1;
      }
    }
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
  revalidatePath(`/app/${practiceId}/media`);
  return { ok: failed === 0, assetIds: added, message: `${added.length} imported, metadata removed.${failed ? ` ${failed} failed.` : ""}` };
}

export async function saveAssetEdit(practiceId: string, assetId: string, recipe: unknown): Promise<MediaResult> {
  await requirePracticeRole(practiceId, [...CLINICAL]);
  const supabase = await createClient();
  const { data } = await supabase.from("media_assets").select("id").eq("id", assetId).eq("practice_id", practiceId).maybeSingle();
  if (!data) return { ok: false, message: "Photo not found." };
  try {
    const r = await saveEdit(assetId, recipe);
    revalidatePath(`/app/${practiceId}/media/${assetId}`);
    return {
      ok: true,
      message:
        r.faces === null
          ? "Saved. Check the result, then confirm it's anonymised."
          : r.faces > 0
            ? `Saved. The automated check found ${r.faces} face${r.faces === 1 ? "" : "s"}: cover or crop before confirming.`
            : "Saved. No faces detected; check for tattoos, jewellery or charts, then confirm.",
    };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

export async function confirmAnonymised(practiceId: string, assetId: string): Promise<MediaResult> {
  await requirePracticeRole(practiceId, [...CLINICAL]);
  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_anonymisation", { p_asset_id: assetId });
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/app/${practiceId}/media`);
  return { ok: true, message: "Confirmed as anonymised. This photo can now be used in content." };
}

export async function relabelAsset(practiceId: string, assetId: string, formData: FormData): Promise<void> {
  await requirePracticeRole(practiceId, [...CLINICAL]);
  const parsed = z
    .object({ title: z.string().max(120), kind: kindSchema, tags: z.string().max(400) })
    .safeParse({ title: formData.get("title") ?? "", kind: formData.get("kind"), tags: formData.get("tags") ?? "" });
  if (!parsed.success) return;
  const tags = parsed.data.tags.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 12);
  const supabase = await createClient();
  await supabase.from("media_assets").update({ title: parsed.data.title || null, kind: parsed.data.kind, tags }).eq("id", assetId).eq("practice_id", practiceId);
  revalidatePath(`/app/${practiceId}/media/${assetId}`);
}

export async function deleteAsset(practiceId: string, assetId: string): Promise<void> {
  await requirePracticeRole(practiceId, [...CLINICAL]);
  const supabase = await createClient();
  const { data: a } = await supabase.from("media_assets").select("id, bucket").eq("id", assetId).eq("practice_id", practiceId).maybeSingle();
  if (!a) return;
  const db = createAdminClient();
  const { data: full } = await db.from("media_assets").select("original_path, edited_path, thumb_path").eq("id", assetId).single();
  const paths = [full?.original_path, full?.edited_path, full?.thumb_path].filter(Boolean) as string[];
  if (paths.length) await db.storage.from(a.bucket).remove(paths);
  await db
    .from("media_assets")
    .update({ deleted_at: new Date().toISOString(), original_path: null, edited_path: null, thumb_path: null, sha256: null })
    .eq("id", assetId);
  revalidatePath(`/app/${practiceId}/media`);
}

export async function disconnectProvider(practiceId: string, provider: string): Promise<void> {
  const { userId } = await requirePracticeRole(practiceId, [...CLINICAL]);
  const supabase = await createClient();
  await supabase.from("media_connections").delete().eq("practice_id", practiceId).eq("user_id", userId).eq("provider", provider);
  revalidatePath(`/app/${practiceId}/media`);
}
