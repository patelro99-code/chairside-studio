/**
 * Photo and video "looks": global light and colour only, shared by the browser editor (canvas/CSS
 * filters) and video export. Nothing here can target a face or teeth. Clinical photos never get a look.
 */

export interface Look {
  exposure: number; // -1..1
  contrast: number; // -1..1
  saturation: number; // -1..1
  warmth: number; // -1..1
  vignette: number; // 0..1
  sharpen: number; // 0..1
  mono: boolean;
}

export const NEUTRAL: Look = { exposure: 0, contrast: 0, saturation: 0, warmth: 0, vignette: 0, sharpen: 0, mono: false };

export const PRESETS: Record<string, { label: string; look: Look }> = {
  natural: { label: "Natural", look: NEUTRAL },
  bright: { label: "Bright", look: { ...NEUTRAL, exposure: 0.25, contrast: 0.08, saturation: 0.06 } },
  warm: { label: "Warm", look: { ...NEUTRAL, exposure: 0.08, warmth: 0.45, saturation: 0.1 } },
  cool: { label: "Clinic cool", look: { ...NEUTRAL, exposure: 0.1, warmth: -0.35, contrast: 0.08 } },
  film: { label: "Film", look: { ...NEUTRAL, contrast: -0.12, saturation: -0.18, warmth: 0.2, vignette: 0.35 } },
  crisp: { label: "Crisp", look: { ...NEUTRAL, contrast: 0.22, sharpen: 0.5, saturation: 0.05 } },
  mono: { label: "Mono", look: { ...NEUTRAL, contrast: 0.15, mono: true, vignette: 0.2 } },
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : 0));

export function clampLook(l: Partial<Look>): Look {
  return {
    exposure: clamp(l.exposure ?? 0, -1, 1),
    contrast: clamp(l.contrast ?? 0, -1, 1),
    saturation: clamp(l.saturation ?? 0, -1, 1),
    warmth: clamp(l.warmth ?? 0, -1, 1),
    vignette: clamp(l.vignette ?? 0, 0, 1),
    sharpen: clamp(l.sharpen ?? 0, 0, 1),
    mono: Boolean(l.mono),
  };
}

export const isNeutral = (l: Look) => JSON.stringify(clampLook(l)) === JSON.stringify(NEUTRAL);

/**
 * CSS/canvas filter string for the global part of a look (vignette and sharpen are drawn separately).
 * Warmth uses sepia + hue rotation for warm, hue rotation + slight desaturation for cool.
 */
export function lookToFilter(l: Look): string {
  const f: string[] = [];
  if (l.exposure) f.push(`brightness(${(1 + l.exposure * 0.6).toFixed(3)})`);
  if (l.contrast) f.push(`contrast(${(1 + l.contrast * 0.5).toFixed(3)})`);
  if (l.mono) f.push("grayscale(1)");
  else if (l.saturation) f.push(`saturate(${(1 + l.saturation).toFixed(3)})`);
  if (!l.mono && l.warmth > 0) f.push(`sepia(${(l.warmth * 0.35).toFixed(3)})`);
  if (!l.mono && l.warmth < 0) f.push(`hue-rotate(${Math.round(l.warmth * 12)}deg)`, `saturate(${(1 + l.warmth * 0.12).toFixed(3)})`);
  return f.length ? f.join(" ") : "none";
}

/* ---------- AI edits (non-clinical photos only) ---------- */

export const AI_SAFETY =
  "Keep every person exactly as they are: do not change faces, skin, teeth, smiles, bodies or expressions. Do not add text, logos or watermarks. Photorealistic, natural result.";

export const AI_EDITS: Record<string, { label: string; prompt: string }> = {
  tidy: { label: "Tidy the room", prompt: "Remove clutter, cables and stray objects from surfaces and the background. Keep the room layout, furniture and equipment." },
  brighten: { label: "Bright and airy", prompt: "Relight the scene with soft, bright, natural daylight, as a professional interior photographer would." },
  background_clean: { label: "Clean background", prompt: "Replace the background behind the people with a softly blurred, bright, modern clinic interior." },
  background_studio: { label: "Studio backdrop", prompt: "Replace the background with a plain, softly lit studio backdrop in a light neutral tone." },
  extend_story: { label: "Extend to 9:16", prompt: "Extend the image naturally above and below so it fills a tall 9:16 frame, matching the existing scene." },
  seasonal: { label: "Seasonal touch", prompt: "Add tasteful seasonal decoration to the room (plants, flowers or subtle festive touches) without covering people." },
};

export function aiEditPrompt(key: string | null, custom: string | null): string {
  const base = key && AI_EDITS[key] ? AI_EDITS[key].prompt : (custom ?? "").trim().slice(0, 400);
  if (!base) throw new Error("Describe the change you want.");
  return `${base} ${AI_SAFETY}`;
}

/** Words that would turn an edit into retouching a person or a clinical result. */
const AI_EDIT_BLOCK = /\b(teeth|tooth|smile|whiter|whiten|veneer|gum|lips?|skin|wrinkle|face|slim|thinner|younger|botox|filler|before|after|result)\b/i;
export const aiEditAllowed = (custom: string) => !AI_EDIT_BLOCK.test(custom);

/* ---------- Plans ---------- */

export type AiKind = "image_edit" | "image_gen" | "video_gen" | "voiceover";

export function aiAllowance(plan: "studio" | "studio_pro", pilot: boolean): Record<AiKind, number> {
  if (plan === "studio_pro" || pilot) return { image_edit: 100, image_gen: 60, video_gen: 12, voiceover: 40 };
  return { image_edit: 0, image_gen: 0, video_gen: 0, voiceover: 0 };
}
