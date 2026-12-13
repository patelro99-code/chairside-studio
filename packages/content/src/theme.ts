import { contrastRatio, parseColor, toHex } from "@chairside/brand";

export interface BrandTokens {
  color_primary: string;
  color_secondary: string;
  color_accent: string;
  color_surface: string;
  color_text: string;
  heading_font: string;
  body_font: string;
  heading_font_print_fallback?: string;
  body_font_print_fallback?: string;
  style_preset: string;
}

export interface ThemeOverride {
  color_primary?: string;
  color_secondary?: string;
  color_accent?: string;
  color_surface?: string;
  color_text?: string;
  heading_font?: string;
  body_font?: string;
}

export interface ResolvedTheme extends BrandTokens {
  /**
   * The compliance band (disclosure, GDC numbers, NHS/private status): always the practice's Brand Kit
   * colours and body font, never an override, and always ≥ 4.5:1 contrast (WCAG AA).
   */
  footerBackground: string;
  footerText: string;
  complianceFont: string;
  /** Decorative header band (follows the override), with readable text on it. */
  headerBackground: string;
  headerText: string;
  /** Heading colour guaranteed ≥ 3:1 on the surface (large text). */
  headingColor: string;
  bodyColor: string;
  overridden: boolean;
  adjustments: string[];
}

const BLACK = "#111111";
const WHITE = "#FFFFFF";

function ratio(a: string, b: string): number {
  const x = parseColor(a);
  const y = parseColor(b);
  return x && y ? contrastRatio(x, y) : 1;
}

function bestOn(bg: string, preferred: string, min: number): string {
  if (ratio(preferred, bg) >= min) return preferred;
  return ratio(BLACK, bg) >= ratio(WHITE, bg) ? BLACK : WHITE;
}

function hexOr(v: string | undefined, fallback: string): string {
  const c = v ? parseColor(v) : null;
  return c ? toHex(c).toUpperCase() : fallback;
}

/**
 * Brand theme is the default. An override applies only when the practice
 * allows it per asset; whatever colours result, compliance text stays legible.
 */
export function resolveTheme(brand: BrandTokens, override: ThemeOverride | null, allowOverride: boolean): ResolvedTheme {
  const use = allowOverride && override ? override : {};
  const t: BrandTokens = {
    ...brand,
    color_primary: hexOr(use.color_primary, brand.color_primary),
    color_secondary: hexOr(use.color_secondary, brand.color_secondary),
    color_accent: hexOr(use.color_accent, brand.color_accent),
    color_surface: hexOr(use.color_surface, brand.color_surface),
    color_text: hexOr(use.color_text, brand.color_text),
    heading_font: use.heading_font?.trim() || brand.heading_font,
    body_font: use.body_font?.trim() || brand.body_font,
  };
  const adjustments: string[] = [];
  const bodyColor = bestOn(t.color_surface, t.color_text, 4.5);
  if (bodyColor !== t.color_text) adjustments.push("Body text colour adjusted for readability.");
  const headingColor = bestOn(t.color_surface, t.color_primary, 3);
  if (headingColor !== t.color_primary) adjustments.push("Heading colour adjusted for contrast.");
  // Compliance text is regulatory, not decoration: it keeps the Brand Kit's own colours and font.
  const footerBackground = hexOr(brand.color_primary, "#1F2937");
  const footerText = bestOn(footerBackground, hexOr(brand.color_surface, WHITE), 4.5);
  const overridden = Object.values(use).some((v) => v !== undefined && v !== null && v !== "");
  const headerBackground = t.color_primary;
  const headerText = bestOn(headerBackground, t.color_surface, 4.5);
  return { ...t, footerBackground, footerText, headerBackground, headerText, complianceFont: brand.body_font, headingColor, bodyColor, overridden, adjustments };
}

export { ratio as contrastBetween };
