"use server";

import { revalidatePath } from "next/cache";
import { brollPrompts, clampLook } from "@chairside/content";
import { AiUnavailable } from "@/lib/ai-media";
import { aiEditPhoto, animatePhoto, captionClips, makeVoiceover, refreshGenerated, resetEdits, saveLook } from "@/lib/photo-edits";
import { requirePracticeRole } from "@/lib/practice";
import { checkTestimonialWords } from "@/lib/testimonials";

type R = { ok: boolean; message: string };
const msg = (e: unknown) => (e instanceof AiUnavailable ? e.message : e instanceof Error ? e.message.slice(0, 200) : "Something went wrong. Try again.");
const ROLES = ["owner", "clinician", "marketing"] as const;

export async function saveLookAction(practiceId: string, assetId: string, form: FormData): Promise<R> {
  await requirePracticeRole(practiceId, [...ROLES]);
  try {
    const file = form.get("image");
    if (!(file instanceof Blob)) return { ok: false, message: "Nothing to save." };
    const look = clampLook(JSON.parse(String(form.get("look") ?? "{}")));
    const framing = JSON.parse(String(form.get("framing") ?? "{}"));
    await saveLook(practiceId, assetId, look, framing, new Uint8Array(await file.arrayBuffer()));
    revalidatePath(`/studio/${practiceId}/photos`);
    return { ok: true, message: "Saved. Designs now use this version." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function resetAction(practiceId: string, assetId: string): Promise<R> {
  await requirePracticeRole(practiceId, [...ROLES]);
  await resetEdits(practiceId, assetId);
  revalidatePath(`/studio/${practiceId}/photos`);
  return { ok: true, message: "Back to the original." };
}

export async function aiEditAction(practiceId: string, assetId: string, preset: string | null, custom: string | null): Promise<R> {
  const { userId } = await requirePracticeRole(practiceId, [...ROLES]);
  try {
    await aiEditPhoto(practiceId, assetId, userId, preset, custom);
    return { ok: true, message: "Done. Compare it with the original before saving your look." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function animateAction(practiceId: string, assetId: string, prompt: string, portrait: boolean): Promise<R & { id?: string }> {
  const { userId } = await requirePracticeRole(practiceId, [...ROLES]);
  try {
    const id = await animatePhoto(practiceId, assetId, userId, String(prompt).slice(0, 500), portrait);
    return { ok: true, message: "Making your clip. It usually takes a minute or two.", id };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function generatedStatusAction(practiceId: string, id: string) {
  await requirePracticeRole(practiceId, [...ROLES]);
  return refreshGenerated(practiceId, id);
}

export async function voiceoverAction(practiceId: string, script: string): Promise<R & { url?: string }> {
  const { userId } = await requirePracticeRole(practiceId, [...ROLES]);
  const text = String(script).trim();
  if (text.length < 5) return { ok: false, message: "Write the words for the voiceover first." };
  const issues = checkTestimonialWords(text);
  if (issues.length) return { ok: false, message: issues[0] };
  try {
    const v = await makeVoiceover(practiceId, userId, text.slice(0, 2500));
    return { ok: true, message: "Voiceover ready.", url: v.url };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Turns a post's caption into 1–3 AI scenes (Runway text-to-video). Returns the clip ids to poll. */
export async function captionClipsAction(practiceId: string, caption: string, scenes: number, portrait: boolean, practiceName?: string): Promise<R & { ids?: string[] }> {
  const { userId } = await requirePracticeRole(practiceId, [...ROLES]);
  const prompts = brollPrompts(String(caption).slice(0, 2500), Math.max(1, Math.min(3, Number(scenes) || 1)), practiceName ? String(practiceName) : undefined);
  if (!prompts.length) return { ok: false, message: "Write a caption or voiceover script first. The scenes are made from its words." };
  try {
    const ids = await captionClips(practiceId, userId, prompts, Boolean(portrait));
    return { ok: true, message: `Making ${ids.length} scene${ids.length === 1 ? "" : "s"}. It usually takes a minute or two.`, ids };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}
