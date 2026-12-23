import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { FONT_CHOICES, SERIF_FONTS } from "@/lib/brand/profile";

/**
 * The files behind every font the brand kit offers. Pictures (through fontconfig) and the leaflet PDF use the same
 * ones. All are under the SIL Open Font License, which allows embedding: see fonts/LICENSES.md.
 */
export const FONT_DIR = join(process.cwd(), "fonts");

const FILES: Record<(typeof FONT_CHOICES)[number], string> = {
  Inter: "Inter",
  "DM Sans": "DMSans",
  Poppins: "Poppins",
  Lora: "Lora",
  "Cormorant Garamond": "CormorantGaramond",
};

/** The file for a font, or the nearest bundled one for a practice that saved a font Arc no longer offers. */
export const fontFile = (family: string, bold: boolean): string =>
  `${FILES[family as keyof typeof FILES] ?? (SERIF_FONTS.has(family) ? "Lora" : "Inter")}-${bold ? "Bold" : "Regular"}.ttf`;

export async function printFonts(theme: { heading_font: string; body_font: string }): Promise<{ heading: Uint8Array; body: Uint8Array }> {
  const [heading, body] = await Promise.all([readFile(join(FONT_DIR, fontFile(theme.heading_font, true))), readFile(join(FONT_DIR, fontFile(theme.body_font, false)))]);
  return { heading: new Uint8Array(heading), body: new Uint8Array(body) };
}
