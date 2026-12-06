/** Colour parsing, conversion and palette selection. */

export interface RGB {
  r: number;
  g: number;
  b: number;
}

const NAMED: Record<string, string> = {
  white: "#ffffff",
  black: "#000000",
  navy: "#000080",
  teal: "#008080",
  maroon: "#800000",
  red: "#ff0000",
  blue: "#0000ff",
  green: "#008000",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  gold: "#ffd700",
  orange: "#ffa500",
  purple: "#800080",
};

/** Parse #rgb, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla() and a few names. Returns null for transparent. */
export function parseColor(input: string): RGB | null {
  const s = input.trim().toLowerCase();
  if (NAMED[s]) return parseColor(NAMED[s]);

  let m = /^#([0-9a-f]{3,4})$/.exec(s);
  if (m) {
    const [r, g, b, a] = m[1].split("").map((c) => parseInt(c + c, 16));
    if (a !== undefined && a < 128) return null;
    return { r, g, b };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) {
    if (m[2] && parseInt(m[2], 16) < 128) return null;
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  m = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const ch = (v: string) => (v.endsWith("%") ? (parseFloat(v) / 100) * 255 : parseFloat(v));
    if (m[4] !== undefined) {
      const a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      if (a < 0.5) return null;
    }
    return clamp({ r: ch(m[1]), g: ch(m[2]), b: ch(m[3]) });
  }
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    if (m[4] !== undefined) {
      const a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      if (a < 0.5) return null;
    }
    return hslToRgb(parseFloat(m[1]), parseFloat(m[2]) / 100, parseFloat(m[3]) / 100);
  }
  return null;
}

function clamp(c: RGB): RGB {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return { r: f(c.r), g: f(c.g), b: f(c.b) };
}

function hslToRgb(h: number, s: number, l: number): RGB {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return clamp({ r: f(0) * 255, g: f(8) * 255, b: f(4) * 255 });
}

export function toHex(c: RGB): string {
  return `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

export function rgbToHsl({ r, g, b }: RGB): { h: number; s: number; l: number } {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;
  return { h, s, l };
}

export function relativeLuminance({ r, g, b }: RGB): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio, 1–21. */
export function contrastRatio(a: RGB, b: RGB): number {
  const [l1, l2] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export interface WeightedColor {
  hex: string;
  weight: number;
  /** Where it came from, e.g. "--brand-primary" or "theme-color". */
  sources: string[];
}

/** Merge near-identical colours (within ~4% per channel) so shades don't split the vote. */
export function mergeSimilar(colors: WeightedColor[]): WeightedColor[] {
  const out: WeightedColor[] = [];
  for (const c of [...colors].sort((x, y) => y.weight - x.weight)) {
    const rgb = parseColor(c.hex)!;
    const match = out.find((o) => {
      const p = parseColor(o.hex)!;
      return Math.abs(p.r - rgb.r) + Math.abs(p.g - rgb.g) + Math.abs(p.b - rgb.b) < 30;
    });
    if (match) {
      match.weight += c.weight;
      match.sources = [...new Set([...match.sources, ...c.sources])].slice(0, 6);
    } else {
      out.push({ ...c, sources: [...c.sources] });
    }
  }
  return out;
}

export interface Palette {
  primary: string;
  secondary: string;
  accent: string;
  surface: string;
  text: string;
}

export const DEFAULT_PALETTE: Palette = {
  primary: "#0F4C5C",
  secondary: "#5F8D96",
  accent: "#E0A458",
  surface: "#FFFFFF",
  text: "#1B1B1B",
};

/**
 * Choose a five-colour palette from weighted candidates.
 *  - primary: heaviest saturated colour (named brand variables weigh most)
 *  - secondary: next saturated colour with a nearby hue, or a lighter/darker primary
 *  - accent: heaviest saturated colour with a clearly different hue
 *  - surface: heaviest very light colour (default white)
 *  - text: heaviest dark colour with >= 4.5:1 contrast on the surface
 */
export function pickPalette(candidates: WeightedColor[]): { palette: Palette; confidence: number } {
  const merged = mergeSimilar(candidates);
  const info = merged.map((c) => ({ ...c, rgb: parseColor(c.hex)!, hsl: rgbToHsl(parseColor(c.hex)!) }));
  const saturated = info.filter((c) => c.hsl.s >= 0.25 && c.hsl.l > 0.12 && c.hsl.l < 0.88);
  const light = info.filter((c) => c.hsl.l >= 0.93);
  const dark = info.filter((c) => c.hsl.l <= 0.3);

  const palette: Palette = { ...DEFAULT_PALETTE };
  let found = 0;

  const surface = light[0];
  if (surface) palette.surface = surface.hex;
  const surfaceRgb = parseColor(palette.surface)!;

  const primary = saturated[0];
  if (primary) {
    palette.primary = primary.hex;
    found++;
    const accent = saturated.find((c) => c !== primary && hueDistance(c.hsl.h, primary.hsl.h) >= 40);
    if (accent) {
      palette.accent = accent.hex;
      found++;
    }
    const secondary = saturated.find(
      (c) => c !== primary && c !== accent && hueDistance(c.hsl.h, primary.hsl.h) < 40,
    );
    if (secondary) {
      palette.secondary = secondary.hex;
      found++;
    } else {
      const { h, s, l } = primary.hsl;
      palette.secondary = toHex(hslToRgb(h, Math.max(0.2, s * 0.6), l < 0.5 ? Math.min(0.75, l + 0.25) : l - 0.2));
    }
  }

  const text = dark.find((c) => contrastRatio(c.rgb, surfaceRgb) >= 4.5);
  if (text) {
    palette.text = text.hex;
    found++;
  }
  if (contrastRatio(parseColor(palette.text)!, surfaceRgb) < 4.5) palette.text = "#1B1B1B";

  return { palette, confidence: Math.min(1, found / 4) };
}
