import "server-only";
import { aiEditAllowed, aiEditPrompt, clampLook, type Look } from "@chairside/content";
import { spend } from "@/lib/ai-spend";
import { AiUnavailable, elevenVoiceover, nanoBananaEdit, providers, runwayStart, runwayStatus, runwayTextStart } from "@/lib/ai-media";
import { readAsset } from "@/lib/media/process";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * In-app editing. Looks ("styled") and AI edits ("ai_edit") are derivatives of non-clinical photos only:
 * the original and the scrubbed baseline are never changed, and the database refuses both on clinical,
 * locked or vault photos.
 */

export interface EditableAsset {
  id: string;
  title: string | null;
  kind: string;
  restylable: boolean;
  look: Look | null;
  hasAiEdit: boolean;
}

export async function loadEditable(practiceId: string, assetId: string): Promise<EditableAsset | null> {
  const db = createAdminClient();
  const { data: a } = await db
    .from("media_assets")
    .select("id, title, kind, bucket, clinical_lock, illustrative, vault_patient_id, deleted_at, status")
    .eq("id", assetId)
    .eq("practice_id", practiceId)
    .maybeSingle();
  if (!a || a.deleted_at || a.status !== "ready" || a.bucket !== "clinical-media") return null;
  const { data: cases } = await db
    .from("clinical_cases")
    .select("id")
    .eq("practice_id", practiceId)
    .eq("is_clinical", true)
    .or(`before_asset_ids.cs.{${assetId}},after_asset_ids.cs.{${assetId}},other_asset_ids.cs.{${assetId}}`)
    .limit(1);
  const restylable = !a.clinical_lock && !a.vault_patient_id && (a.illustrative || a.kind === "other") && !(cases ?? []).length;
  const { data: ds } = await db.from("media_derivatives").select("kind, recipe").eq("asset_id", assetId).in("kind", ["styled", "ai_edit"]).is("superseded_at", null);
  const styled = (ds ?? []).find((d) => d.kind === "styled");
  return {
    id: a.id as string,
    title: a.title as string | null,
    kind: a.kind as string,
    restylable,
    look: styled ? clampLook(((styled.recipe as { look?: Partial<Look> }).look ?? {}) as Partial<Look>) : null,
    hasAiEdit: (ds ?? []).some((d) => d.kind === "ai_edit"),
  };
}

async function readDerivative(assetId: string, kind: "styled" | "ai_edit" | "polished") {
  const db = createAdminClient();
  const { data: d } = await db.from("media_derivatives").select("storage_path").eq("asset_id", assetId).eq("kind", kind).is("superseded_at", null).maybeSingle();
  if (!d?.storage_path) return null;
  const { data: blob } = await db.storage.from("clinical-media").download(d.storage_path as string);
  return blob ? { bytes: Buffer.from(await blob.arrayBuffer()), contentType: blob.type || "image/jpeg" } : null;
}

/** The image a look is applied to: the AI-edited photo if there is one, else the framed original. */
export async function readEditBase(assetId: string) {
  return (await readDerivative(assetId, "ai_edit")) ?? readAsset(assetId, "edited");
}

/** What designs use: look > AI edit > automatic polish > the framed original. */
export async function readStyledBest(assetId: string) {
  return (await readDerivative(assetId, "styled")) ?? (await readDerivative(assetId, "ai_edit")) ?? (await readDerivative(assetId, "polished")) ?? readAsset(assetId, "edited");
}

async function putDerivative(practiceId: string, assetId: string, kind: "styled" | "ai_edit", bytes: Uint8Array, contentType: string, recipe: Record<string, unknown>) {
  const db = createAdminClient();
  const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
  const path = `${practiceId}/derived/${assetId}/${kind}-${Date.now()}.${ext}`;
  const up = await db.storage.from("clinical-media").upload(path, bytes, { contentType, upsert: false });
  if (up.error) throw new Error(up.error.message);
  const retire = kind === "ai_edit" ? ["styled", "ai_edit"] : ["styled"];
  await db.from("media_derivatives").update({ superseded_at: new Date().toISOString() }).eq("asset_id", assetId).in("kind", retire).is("superseded_at", null);
  const { error } = await db.from("media_derivatives").insert({ practice_id: practiceId, asset_id: assetId, kind, storage_path: path, bytes: bytes.length, recipe });
  if (error) throw new Error(error.message.includes("only be cropped") ? "Clinical photos can only be cropped, rotated or flipped." : error.message);
}

export async function saveLook(practiceId: string, assetId: string, look: Look, framing: unknown, bytes: Uint8Array) {
  if (bytes.length > 12_000_000) throw new Error("That image is too large to save.");
  const head = Buffer.from(bytes.slice(0, 4)).toString("hex");
  if (head !== "ffd8ffe0" && head !== "ffd8ffe1" && head !== "ffd8ffdb" && !head.startsWith("ffd8")) throw new Error("Expected a JPEG.");
  await putDerivative(practiceId, assetId, "styled", bytes, "image/jpeg", { look: clampLook(look), framing, locked: false });
}

export async function resetEdits(practiceId: string, assetId: string) {
  await createAdminClient().from("media_derivatives").update({ superseded_at: new Date().toISOString() }).eq("practice_id", practiceId).eq("asset_id", assetId).in("kind", ["styled", "ai_edit"]).is("superseded_at", null);
}

export async function aiEditPhoto(practiceId: string, assetId: string, userId: string, preset: string | null, custom: string | null) {
  if (custom && !aiEditAllowed(custom)) throw new AiUnavailable("AI edits can change rooms, backgrounds and light, but never people's faces, teeth or skin.");
  const ed = await loadEditable(practiceId, assetId);
  if (!ed?.restylable) throw new AiUnavailable("Clinical photos can only be cropped, rotated or flipped.");
  const base = await readEditBase(assetId);
  if (!base) throw new Error("Photo not found.");
  if (!providers().imageAi) throw new AiUnavailable("AI photo editing isn't switched on yet.");
  const out = await spend({ practiceId, kind: "image_edit", provider: "ai_gateway", cost: "image_edit", actor: userId }, () => nanoBananaEdit(new Uint8Array(base.bytes), aiEditPrompt(preset, custom)));
  await putDerivative(practiceId, assetId, "ai_edit", out, "image/png", { preset, custom: custom?.slice(0, 400) ?? null, model: "nano-banana", locked: false });
}

/* ---------------- Generated video and voice ---------------- */

export async function animatePhoto(practiceId: string, assetId: string, userId: string, prompt: string, portrait: boolean): Promise<string> {
  const ed = await loadEditable(practiceId, assetId);
  if (!ed?.restylable) throw new AiUnavailable("Clinical photos can't be animated. Use a team, practice or library photo.");
  if (!aiEditAllowed(prompt)) throw new AiUnavailable("Describe the motion of the scene or camera, not changes to people.");
  if (!providers().runway) throw new AiUnavailable("AI video isn't switched on yet.");
  const img = await readStyledBest(assetId);
  if (!img) throw new Error("Photo not found.");
  const sharp = (await import("sharp")).default;
  const jpeg = await sharp(img.bytes).resize({ width: 1280, height: 1280, fit: "inside" }).jpeg({ quality: 85 }).toBuffer();
  const task = await spend({ practiceId, kind: "video_gen", provider: "runway", cost: "video_photo_second", quantity: 5, actor: userId }, () => runwayStart(`data:image/jpeg;base64,${jpeg.toString("base64")}`, `${prompt.trim() || "Slow, gentle camera push-in, natural movement"}. Keep people's faces and teeth unchanged.`, portrait, 5));
  const db = createAdminClient();
  const { data, error } = await db.from("generated_media").insert({ practice_id: practiceId, kind: "video", provider: "runway", provider_task_id: task, from_asset_id: assetId, prompt: prompt.slice(0, 2000), seconds: 5, created_by: userId }).select("id").single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

/** Checks a pending Runway video; stores it when ready. Returns a short-lived URL when ready. */
export async function refreshGenerated(practiceId: string, id: string): Promise<{ status: string; url?: string; error?: string }> {
  const db = createAdminClient();
  const { data: g } = await db.from("generated_media").select("id, status, provider_task_id, storage_path, error, kind").eq("id", id).eq("practice_id", practiceId).maybeSingle();
  if (!g) return { status: "failed", error: "Not found." };
  if (g.status === "pending" && g.provider_task_id) {
    const s = await runwayStatus(g.provider_task_id as string);
    if (s.status === "ready" && s.url) {
      const res = await fetch(s.url, { signal: AbortSignal.timeout(60_000) });
      const bytes = new Uint8Array(await res.arrayBuffer());
      const path = `${practiceId}/generated/${id}.mp4`;
      const up = await db.storage.from("clinical-media").upload(path, bytes, { contentType: "video/mp4", upsert: true });
      if (up.error) return { status: "pending" };
      await db.from("generated_media").update({ status: "ready", storage_path: path, updated_at: new Date().toISOString() }).eq("id", id);
      g.status = "ready";
      g.storage_path = path;
    } else if (s.status === "failed") {
      await db.from("generated_media").update({ status: "failed", error: s.error ?? null, updated_at: new Date().toISOString() }).eq("id", id);
      return { status: "failed", error: s.error };
    }
  }
  if (g.status === "ready" && g.storage_path) {
    const { data: signed } = await db.storage.from("clinical-media").createSignedUrl(g.storage_path as string, 60 * 30);
    return { status: "ready", url: signed?.signedUrl };
  }
  return { status: g.status as string, error: (g.error as string | null) ?? undefined };
}

/** Starts one AI clip per scene prompt (made from the post's own caption). Each clip counts as one video. */
export async function captionClips(practiceId: string, userId: string, prompts: string[], portrait: boolean, seconds = 5): Promise<string[]> {
  const db = createAdminClient();
  const ids: string[] = [];
  for (const prompt of prompts.slice(0, 3)) {
    if (!providers().runway) throw new AiUnavailable("AI video isn't switched on yet. Add a Runway key in Automations & keys.");
    const task = await spend({ practiceId, kind: "video_gen", provider: "runway", cost: "video_text_second", quantity: seconds, actor: userId }, () => runwayTextStart(prompt, portrait, seconds));
    const { data, error } = await db.from("generated_media").insert({ practice_id: practiceId, kind: "video", provider: "runway", provider_task_id: task, prompt: prompt.slice(0, 2000), seconds, created_by: userId }).select("id").single();
    if (error) throw new Error(error.message);
    ids.push(data.id as string);
  }
  return ids;
}

export async function makeVoiceover(practiceId: string, userId: string, script: string): Promise<{ id: string; url: string }> {
  if (!providers().elevenlabs) throw new AiUnavailable("Voiceovers aren't switched on yet.");
  const bytes = await spend({ practiceId, kind: "voiceover", provider: "elevenlabs", cost: "voiceover", actor: userId }, () => elevenVoiceover(script));
  const db = createAdminClient();
  const { data, error } = await db.from("generated_media").insert({ practice_id: practiceId, kind: "audio", provider: "elevenlabs", status: "ready", prompt: script.slice(0, 2000), created_by: userId }).select("id").single();
  if (error) throw new Error(error.message);
  const path = `${practiceId}/generated/${data.id}.mp3`;
  const up = await db.storage.from("clinical-media").upload(path, bytes, { contentType: "audio/mpeg", upsert: true });
  if (up.error) throw new Error(up.error.message);
  await db.from("generated_media").update({ storage_path: path }).eq("id", data.id);
  const { data: signed } = await db.storage.from("clinical-media").createSignedUrl(path, 60 * 30);
  return { id: data.id as string, url: signed!.signedUrl };
}
