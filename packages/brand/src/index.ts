import { DEFAULT_PALETTE, pickPalette, type Palette, type WeightedColor } from "./color";
import { extractFromCss, pickFonts, type SiteSignals, type SocialNetwork } from "./extract";
import { analyseTone, type ToneProfile } from "./tone";

export * from "./color";
export * from "./extract";
export * from "./tone";
export * from "./safe-url";

export type StylePreset = "clinical_minimalist" | "warm_family" | "luxury_aesthetic" | "modern_bold" | "custom";

export interface BrandSuggestion {
  palette: Palette;
  heading_font: string;
  body_font: string;
  style_preset: StylePreset;
  tone_of_voice: ToneProfile;
  social_handles: Partial<Record<SocialNetwork, string>>;
  logo_candidates: SiteSignals["logoCandidates"];
  sample_copy: string;
  confidence: number;
  notes: string[];
}

/** Guess a style preset from palette and fonts. Practices can change it in one click. */
export function guessStylePreset(palette: Palette, headingFont: string): StylePreset {
  const serif = /serif|playfair|cormorant|garamond|lora|merriweather|didot|bodoni|libre baskerville/i.test(headingFont) &&
    !/sans/i.test(headingFont);
  const hex = (h: string) => parseInt(h.slice(1), 16);
  const p = hex(palette.primary);
  const [r, g, b] = [(p >> 16) & 255, (p >> 8) & 255, p & 255];
  const dark = (r + g + b) / 3 < 70;
  const warm = r > b + 30;
  if (serif || (dark && /gold|#c[0-9a-f]9|#d4af37/i.test(palette.accent))) return "luxury_aesthetic";
  if (warm && !dark) return "warm_family";
  if (Math.max(r, g, b) - Math.min(r, g, b) > 150) return "modern_bold";
  return "clinical_minimalist";
}

/**
 * Combine signals from the website, its stylesheets, an optional logo palette
 * and handles the practice typed, into a Brand Kit suggestion for approval.
 */
export function buildBrandSuggestion(input: {
  site?: SiteSignals | null;
  stylesheets?: string[];
  logoColors?: WeightedColor[];
  manualHandles?: Partial<Record<SocialNetwork, string>>;
  locale?: string;
}): BrandSuggestion {
  const colors: WeightedColor[] = [...(input.site?.colors ?? [])];
  const fonts = [...(input.site?.fonts ?? [])];
  for (const css of input.stylesheets ?? []) {
    const r = extractFromCss(css, "stylesheet");
    colors.push(...r.colors);
    fonts.push(...r.fonts);
  }
  // Logo colours are a strong signal for brand identity.
  for (const c of input.logoColors ?? []) colors.push({ ...c, weight: c.weight * 4, sources: ["logo", ...c.sources] });

  const notes: string[] = [];
  const { palette, confidence } = colors.length
    ? pickPalette(colors)
    : { palette: { ...DEFAULT_PALETTE }, confidence: 0 };
  if (!colors.length) notes.push("No colours found; default palette used.");

  const picked = pickFonts(fonts);
  if (!picked.heading) notes.push("No web fonts found; Inter used.");

  const spellingFallback = input.locale === "en-US" ? "en-US" : "en-GB";
  const sample = [input.site?.description, input.site?.sampleCopy].filter(Boolean).join("\n");
  const tone = analyseTone(sample, spellingFallback);
  if (!sample) notes.push("No website copy found; default tone used.");

  const heading = picked.heading ?? "Inter";
  return {
    palette,
    heading_font: heading,
    body_font: picked.body ?? "Inter",
    style_preset: guessStylePreset(palette, heading),
    tone_of_voice: tone,
    social_handles: { ...(input.site?.socialHandles ?? {}), ...cleanHandles(input.manualHandles ?? {}) },
    logo_candidates: input.site?.logoCandidates ?? [],
    sample_copy: (input.site?.sampleCopy ?? "").slice(0, 2000),
    confidence: Math.round((confidence * 0.7 + (picked.heading ? 0.15 : 0) + (sample ? 0.15 : 0)) * 100) / 100,
    notes,
  };
}

function cleanHandles(h: Partial<Record<SocialNetwork, string>>): Partial<Record<SocialNetwork, string>> {
  const out: Partial<Record<SocialNetwork, string>> = {};
  for (const [k, v] of Object.entries(h) as [SocialNetwork, string | undefined][]) {
    const t = v?.trim();
    if (!t) continue;
    out[k] = ["instagram", "tiktok", "x"].includes(k) && !t.startsWith("@") ? `@${t}` : t;
  }
  return out;
}
