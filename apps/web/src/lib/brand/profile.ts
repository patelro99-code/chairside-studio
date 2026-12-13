import { z } from "zod";

export const STYLE_PRESETS = [
  { value: "clinical_minimalist", label: "Clinical minimalist" },
  { value: "warm_family", label: "Warm family" },
  { value: "luxury_aesthetic", label: "Luxury aesthetic" },
  { value: "modern_bold", label: "Modern bold" },
  { value: "custom", label: "Custom" },
] as const;

export const FONT_CHOICES = [
  "Inter", "Lato", "Open Sans", "Montserrat", "Poppins", "Nunito Sans", "Source Sans 3", "Work Sans", "DM Sans",
  "Raleway", "Roboto", "Manrope", "Playfair Display", "Cormorant Garamond", "Lora", "Merriweather", "Libre Baskerville",
  "Fraunces",
] as const;

export const SERIF_FONTS = new Set(["Playfair Display", "Cormorant Garamond", "Lora", "Merriweather", "Libre Baskerville", "Fraunces"]);

export interface BrandProfile {
  practice_id: string;
  logo_primary_path: string | null;
  logo_light_path: string | null;
  logo_dark_path: string | null;
  logo_icon_path: string | null;
  color_primary: string;
  color_secondary: string;
  color_accent: string;
  color_surface: string;
  color_text: string;
  heading_font: string;
  heading_font_web_fallback: string;
  heading_font_print_fallback: string;
  body_font: string;
  body_font_web_fallback: string;
  body_font_print_fallback: string;
  style_preset: (typeof STYLE_PRESETS)[number]["value"];
  style_tokens: Record<string, unknown>;
  tone_of_voice: {
    formality?: string;
    reading_age?: number;
    person?: string;
    spelling?: string;
    do?: string[];
    avoid?: string[];
  };
  sample_copy: string | null;
  website_url: string | null;
  social_handles: Record<string, string>;
  enforce_brand_theme_by_default: boolean;
  watermark_enabled: boolean;
  watermark_text: string | null;
  watermark_position: "bottom_border" | "top_border";
  source: "default" | "manual" | "extracted";
  extracted_at: string | null;
  extraction_report: Record<string, unknown> | null;
  approved_at: string | null;
  version: number;
}

export const BRAND_COLUMNS =
  "practice_id, logo_primary_path, logo_light_path, logo_dark_path, logo_icon_path, color_primary, color_secondary, color_accent, color_surface, color_text, heading_font, heading_font_web_fallback, heading_font_print_fallback, body_font, body_font_web_fallback, body_font_print_fallback, style_preset, style_tokens, tone_of_voice, sample_copy, website_url, social_handles, enforce_brand_theme_by_default, watermark_enabled, watermark_text, watermark_position, source, extracted_at, extraction_report, approved_at, version";

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Use a #RRGGBB colour").transform((v) => v.toUpperCase());
const fontName = z.string().trim().min(2).max(60).regex(/^[\w\s-]+$/, "Font names use letters, numbers and spaces");
const lines = z
  .string()
  .max(2000)
  .transform((v) => v.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 12));
const handle = z.string().trim().max(120).optional().transform((v) => v || undefined);

export const brandFormSchema = z.object({
  color_primary: hex,
  color_secondary: hex,
  color_accent: hex,
  color_surface: hex,
  color_text: hex,
  heading_font: fontName,
  body_font: fontName,
  style_preset: z.enum(["clinical_minimalist", "warm_family", "luxury_aesthetic", "modern_bold", "custom"]),
  formality: z.enum(["friendly", "warm_professional", "formal"]),
  person: z.enum(["we", "i", "third"]),
  spelling: z.enum(["en-GB", "en-US", "en-AU", "pt-PT", "pt-BR"]),
  reading_age: z.coerce.number().int().min(8).max(18),
  tone_do: lines,
  tone_avoid: lines,
  website_url: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((v) => (v ? (v.startsWith("http") ? v : `https://${v}`) : null)),
  instagram: handle,
  facebook: handle,
  tiktok: handle,
  linkedin: handle,
  enforce_brand_theme_by_default: z.enum(["on", "off"]).optional().transform((v) => v !== "off"),
  watermark_enabled: z.enum(["on", "off"]).optional().transform((v) => v === "on"),
  watermark_text: z.string().trim().max(60).optional().transform((v) => v || null),
  watermark_position: z.enum(["bottom_border", "top_border"]).default("bottom_border"),
});

export function fallbacksFor(font: string): { web: string; print: string } {
  const serif = SERIF_FONTS.has(font);
  return serif
    ? { web: 'Georgia, "Times New Roman", serif', print: "Georgia, Times, serif" }
    : { web: 'system-ui, -apple-system, "Segoe UI", sans-serif', print: "Helvetica, Arial, sans-serif" };
}

/** Google Fonts stylesheet URL for previews (fonts are public; no personal data sent). */
export function googleFontsHref(fonts: string[]): string {
  const families = [...new Set(fonts)].map((f) => `family=${encodeURIComponent(f).replace(/%20/g, "+")}:wght@400;600;700`);
  return `https://fonts.googleapis.com/css2?${families.join("&")}&display=swap`;
}
