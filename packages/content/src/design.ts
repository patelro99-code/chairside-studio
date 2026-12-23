import { contrastRatio, parseColor, toHex } from "@chairside/brand";
import { FORMATS, type ContentFormat, type Frame } from "./formats";
import type { Aesthetic } from "./orchestrator";
import { wrapWords } from "./phone";
import type { ResolvedTheme } from "./theme";

/**
 * Agency-style SVG designs in four aesthetics. Every design is derived from
 * the practice's resolved theme (brand colours + legibility-safe footer), so
 * compliance copy is always readable whatever the aesthetic.
 */

export function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** Greedy wrap by character count. Every word is kept. */
export function wrap(text: string, maxChars: number): string[] {
  return wrapBy(text, (s) => s.length <= maxChars);
}

function wrapBy(text: string, fits: (line: string) => boolean): string[] {
  const lines: string[] = [];
  let line = "";
  for (const w of wrapWords(text)) {
    const next = line ? `${line} ${w}` : w;
    if (line && !fits(next)) {
      lines.push(line);
      line = w;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

// Letter widths (hundredths of the font size, from "space" to "~"): the widest of all the bundled fonts, so a line
// that fits here fits in whichever font the practice chose.
const BOLD = [35,46,55,90,70,102,90,34,48,48,56,84,38,58,38,70,70,70,70,70,70,70,70,70,70,70,40,40,84,84,84,59,108,78,85,80,87,76,71,85,94,47,58,87,70,111,91,87,75,87,83,72,74,87,78,112,78,73,73,51,80,51,84,83,52,68,72,61,72,68,44,72,73,38,36,69,38,106,73,69,72,72,53,60,48,73,65,92,65,65,58,71,37,71,84];
const REGULAR = [32,40,47,84,64,98,89,30,45,45,52,84,32,55,32,69,68,64,64,64,65,64,64,64,64,64,34,34,84,84,84,54,101,72,73,77,80,73,69,80,87,40,57,75,66,102,88,82,67,82,75,69,67,84,72,103,71,68,69,42,69,42,84,73,50,68,68,61,68,62,37,68,64,32,31,61,32,103,64,64,68,68,48,53,40,64,59,86,59,59,55,64,34,64,84];
/** Width of a line at font size 1. */
export const lineWidth = (s: string, bold: boolean) => [...s].reduce((n, ch) => n + ((bold ? BOLD : REGULAR)[ch.charCodeAt(0) - 32] ?? 80) / 100, 0);

const rgb = (hex: string) => parseColor(hex) ?? { r: 0, g: 0, b: 0 };
export function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return toHex({ r: Math.round(x.r + (y.r - x.r) * t), g: Math.round(x.g + (y.g - x.g) * t), b: Math.round(x.b + (y.b - x.b) * t) }).toUpperCase();
}
const ratio = (a: string, b: string) => contrastRatio(rgb(a), rgb(b));
/** Black or white (or the preferred colour, if it already contrasts enough) on a background. */
export function readableOn(bg: string, preferred = "#FFFFFF", min = 4.5): string {
  if (ratio(preferred, bg) >= min) return preferred;
  return ratio("#111111", bg) >= ratio("#FFFFFF", bg) ? "#111111" : "#FFFFFF";
}

export const ICONS = {
  tooth: "M20 10C5 10 0 30 8 50C14 66 16 92 26 92C34 92 34 70 50 70C66 70 66 92 74 92C84 92 86 66 92 50C100 30 95 10 80 10C68 10 62 18 50 18C38 18 32 10 20 10Z",
  sparkle: "M50 0L60 40L100 50L60 60L50 100L40 60L0 50L40 40Z",
  check: "M10 52L38 80L90 22",
  heart: "M50 88C20 66 4 50 4 30C4 14 16 4 30 4C40 4 46 10 50 16C54 10 60 4 70 4C84 4 96 14 96 30C96 50 80 66 50 88Z",
};

export interface DesignOptions {
  format: ContentFormat;
  theme: ResolvedTheme;
  aesthetic: Aesthetic;
  practiceName: string;
  disclosure: string;
  kicker?: string | null;
  imageHref?: string | null;
  /** When set with imageHref, renders a before/after split. */
  afterImageHref?: string | null;
  logoHref?: string | null;
  qrSvgInner?: string | null;
  index?: number;
  total?: number;
  /** Headline size and place shared by every frame of one story or loop. See sharedHeadline. */
  headline?: SharedHeadline | null;
  /** Practice watermark. Always drawn in the border bands, never over the photo. */
  watermark?: Watermark | null;
}

export interface Watermark {
  text: string;
  position: "bottom_border" | "top_border";
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const boxesOverlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const isScreen = (f: ContentFormat) => f === "tv_video";

/** What the frames of one story or loop have in common, so the headline doesn't change size or jump between them. */
export interface SharedHeadline {
  size: number;
  /** First baseline, for frames whose words are placed on the page rather than under a photo. */
  top: number;
  /** The photo's share of the page. */
  imgShare: number;
}

interface Layout {
  imgShare: number;
  imgBox: Box;
  headingSize: number;
  bodySize: number;
  headLines: string[];
  bodyLines: string[];
  /** Baseline of the first heading line. */
  top: number;
  /** Lowest point the words may reach. */
  bottom: number;
  textW: number;
  tooLong: Array<"headline" | "text">;
}

/**
 * Finds the largest size at which every word fits. The photo gives up some room first, then the text shrinks to a
 * readable floor. Past the floor `tooLong` says what to shorten, and the words still aren't cut.
 */
function fitText(frame: Frame, o: Pick<DesignOptions, "format" | "aesthetic"> & { hasImg: boolean; hasQr: boolean; hasLogo: boolean }, shared?: SharedHeadline | null): Layout {
  const spec = FORMATS[o.format];
  const W = spec.width || 1080;
  const H = spec.height || 1350;
  const landscape = W > H;
  const unit = Math.min(W, H);
  const pad = Math.round(unit * 0.075);
  const footerH = Math.round(H * (landscape ? 0.085 : 0.07));
  const lux = o.aesthetic === "luxury_minimalist";
  const screen = isScreen(o.format);
  const { hasImg, hasQr } = o;
  const qrTop = H - footerH - pad - unit * 0.2 - 22 - unit * 0.03;
  const kickerGap = unit * 0.075;

  const headBase = Math.round(unit * (screen ? 0.102 : landscape ? 0.082 : hasImg ? 0.068 : 0.085) * (lux ? 0.92 : 1));
  const bodyBase = Math.round(screen ? unit * 0.067 * (lux ? 0.96 : 1) : headBase * (lux ? 0.48 : 0.5));
  const bodyFloor = Math.min(1, (unit * (screen ? 0.041 : 0.026)) / bodyBase);

  // imgShare: the photo's share of the height (portrait) or of the width (landscape).
  const at = (share: number, headScale: number, bodyScale: number) => {
    const imgShare = Math.min(share, shared?.imgShare ?? share);
    const split = Math.round(W * (1 - imgShare));
    const textW = landscape ? (hasImg ? split - pad * 2 : W - pad * 2 - (hasQr ? unit * 0.2 + pad : 0)) : W - pad * 2;
    const logoRoom = landscape && o.hasLogo ? Math.round(unit * 0.09) : 0;
    const imgBox = landscape
      ? { x: split, y: pad + logoRoom, w: W - split - pad, h: H - footerH - pad * 2 - logoRoom }
      : { x: pad, y: pad + Math.round(unit * 0.09), w: W - pad * 2, h: Math.round((H - footerH) * imgShare) };
    const headingSize = Math.min(headBase * headScale, shared?.size ?? Infinity);
    const bodySize = bodyBase * bodyScale;
    const spacing = lux ? 1 : 0;
    const headLines = wrapBy(frame.heading, (l) => lineWidth(l, true) * headingSize + l.length * spacing <= textW);
    const bodyLines = wrapBy(frame.body, (l) => lineWidth(l, false) * bodySize <= textW);
    // From the first heading baseline to the bottom of the last body line.
    const below = headLines.length * headingSize * 1.12 + headingSize * 0.35 + bodySize * 0.9 + Math.max(0, bodyLines.length - 1) * bodySize * 1.42 + bodySize * 0.3;
    const areaTop = pad + unit * 0.08 + kickerGap;
    const bottom = hasQr && (!landscape || hasImg) ? qrTop - unit * 0.02 : landscape && !hasImg && !hasQr && !lux ? H - footerH - pad - unit * 0.08 : H - footerH - pad * 0.95;
    const blockH = headingSize + below;
    const top = hasImg && !landscape ? imgBox.y + imgBox.h + Math.round(unit * 0.09) : Math.min(areaTop + headingSize + Math.max(0, (bottom - areaTop - blockH) / 2), shared?.top ?? Infinity);
    const wordFits = (s: string, size: number, bold: boolean) => wrapWords(s).every((w) => lineWidth(w, bold) * size <= textW);
    const headOk = headLines.length <= 4 && wordFits(frame.heading, headingSize, true) && top + headLines.length * headingSize * 1.12 <= bottom;
    const ok = headOk && wordFits(frame.body, bodySize, false) && top + below <= bottom;
    return { imgShare, imgBox, headingSize, bodySize, headLines, bodyLines, top, bottom, textW, headOk, ok };
  };

  const steps: Array<[number, number, number]> = [];
  const shares = landscape ? [0.48, 0.41, 0.34] : [0.44, 0.38, 0.32];
  for (const s of [1, 0.94, 0.88]) steps.push([shares[0], s, Math.max(bodyFloor, s)]);
  for (const share of shares.slice(1)) steps.push([share, 0.88, Math.max(bodyFloor, 0.88)]);
  const least = shares.at(-1)!;
  for (let s = 0.82; s > 0.6; s -= 0.04) steps.push([least, s, Math.max(bodyFloor, s)]);
  steps.push([least, 0.6, bodyFloor]);
  for (const step of steps) {
    const l = at(...step);
    if (l.ok) return { ...l, tooLong: [] };
  }
  const floor = at(least, 0.6, bodyFloor);
  const tooLong: Layout["tooLong"] = floor.headOk ? ["text"] : ["headline"];
  let l = floor;
  for (let s = 0.95; !l.ok && s > 0.1; s *= 0.95) l = at(least, 0.6 * s, bodyFloor * s);
  return { ...l, tooLong };
}

/** The size, height and photo share that suit the longest frame, for all of them to use. Frames too long to approve are left out. */
export function sharedHeadline(frames: Array<{ frame: Frame; hasImage: boolean; hasQr?: boolean; hasLogo?: boolean }>, o: { format: ContentFormat; aesthetic: Aesthetic }): SharedHeadline | null {
  const fit = (f: (typeof frames)[number], s?: SharedHeadline) => fitText(f.frame, { ...o, hasImg: f.hasImage, hasQr: Boolean(f.hasQr), hasLogo: Boolean(f.hasLogo) }, s);
  const usable = frames.filter((f) => !fit(f).tooLong.length);
  if (usable.length < 2) return null;
  const own = usable.map((f) => fit(f));
  const imgShare = Math.min(1, ...own.filter((_, i) => usable[i].hasImage).map((l) => l.imgShare));
  const size = Math.min(...own.map((l) => l.headingSize));
  const portrait = FORMATS[o.format].height >= FORMATS[o.format].width;
  const placed = usable.filter((f) => !(portrait && f.hasImage)).map((f) => fit(f, { size, imgShare, top: Infinity }).top);
  return { size, imgShare, top: Math.min(...placed) };
}

/** What has to be shortened before this frame can be approved. Empty when it all fits at a readable size. */
export function tooLongFor(frame: Frame, o: { format: ContentFormat; aesthetic: Aesthetic; hasImage: boolean; hasQr?: boolean; hasLogo?: boolean }): Array<"headline" | "text"> {
  return fitText(frame, { format: o.format, aesthetic: o.aesthetic, hasImg: o.hasImage, hasQr: Boolean(o.hasQr), hasLogo: Boolean(o.hasLogo) }).tooLong;
}

export function aestheticFor(stylePreset: string): Aesthetic {
  return (
    ({ clinical_minimalist: "modern_editorial", warm_family: "warm_family", luxury_aesthetic: "luxury_minimalist", modern_bold: "vibrant_clinic" } as Record<string, Aesthetic>)[stylePreset] ?? "modern_editorial"
  );
}

export function renderDesignSvg(frame: Frame, o: DesignOptions): string {
  const spec = FORMATS[o.format];
  const W = spec.width || 1080;
  const H = spec.height || 1350;
  const t = o.theme;
  const landscape = W > H;
  const unit = Math.min(W, H);
  const pad = Math.round(unit * 0.075);
  const footerH = Math.round(H * (landscape ? 0.085 : 0.07));
  const footerSize = isScreen(o.format) ? Math.round(H * 0.037) : Math.max(17, Math.round(footerH * 0.28));
  const hf = `${escapeXml(t.heading_font)}, ${/playfair|garamond|lora|merriweather|baskerville|fraunces/i.test(t.heading_font) ? "serif" : "sans-serif"}`;
  const bf = `${escapeXml(t.body_font)}, sans-serif`;
  const cf = `${escapeXml(t.complianceFont || t.body_font)}, sans-serif`;
  const a = o.aesthetic;

  // Palette per aesthetic, harmonised from brand colours.
  const P = {
    modern_editorial: { bg: t.color_surface, bg2: t.color_surface, ink: t.bodyColor, head: t.headingColor, accent: t.color_accent, line: mix(t.color_primary, t.color_surface, 0.75) },
    vibrant_clinic: { bg: t.color_primary, bg2: mix(t.color_secondary, t.color_primary, 0.45), ink: "", head: "", accent: mix(t.color_accent, "#FFFFFF", 0.15), line: "#FFFFFF" },
    warm_family: { bg: mix(t.color_accent, "#FFFFFF", 0.88), bg2: mix(t.color_secondary, "#FFFFFF", 0.7), ink: "", head: "", accent: t.color_accent, line: mix(t.color_secondary, "#FFFFFF", 0.4) },
    luxury_minimalist: { bg: mix(t.color_primary, "#0B0B0B", 0.72), bg2: mix(t.color_primary, "#0B0B0B", 0.86), ink: "", head: "", accent: mix(t.color_accent, "#D4B483", 0.55), line: mix(t.color_accent, "#D4B483", 0.55) },
  }[a];
  const mid = mix(P.bg, P.bg2, 0.5);
  const head = P.head || readableOn(mid, a === "warm_family" ? t.color_primary : "#FFFFFF", 3);
  const ink = P.ink || readableOn(mid, a === "warm_family" ? t.color_text : "#FFFFFF", 4.5);
  const radius = a === "luxury_minimalist" ? 2 : a === "modern_editorial" ? 18 : 40;

  const hasImg = Boolean(o.imageHref);
  const split = hasImg && Boolean(o.afterImageHref);
  const { imgBox, headingSize, bodySize, headLines, bodyLines, top } = fitText(frame, { format: o.format, aesthetic: a, hasImg, hasQr: Boolean(o.qrSvgInner), hasLogo: Boolean(o.logoHref) }, o.headline);
  const textX = pad;
  const anchor = a === "luxury_minimalist" && !landscape ? "middle" : "start";
  const kickerGap = unit * 0.075;
  const tx = anchor === "middle" ? W / 2 : textX;

  // --- Background layers -----------------------------------------------------
  const defs: string[] = [
    `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${P.bg}"/><stop offset="1" stop-color="${P.bg2}"/></linearGradient>`,
    `<clipPath id="imgclip"><rect x="${imgBox.x}" y="${imgBox.y}" width="${imgBox.w}" height="${imgBox.h}" rx="${radius}"/></clipPath>`,
    `<filter id="shadow" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="${Math.round(unit * 0.012)}" stdDeviation="${Math.round(unit * 0.018)}" flood-color="#000" flood-opacity="0.22"/></filter>`,
  ];
  const layers: string[] = [`<rect width="${W}" height="${H}" fill="url(#bg)"/>`];
  if (a === "vibrant_clinic") {
    layers.push(
      `<circle cx="${W * 0.92}" cy="${H * 0.1}" r="${unit * 0.32}" fill="#FFFFFF" opacity="0.10"/>`,
      `<circle cx="${W * 0.05}" cy="${H * 0.72}" r="${unit * 0.22}" fill="${P.accent}" opacity="0.35"/>`,
      `<circle cx="${W * 0.8}" cy="${H * 0.82}" r="${unit * 0.09}" fill="#FFFFFF" opacity="0.12"/>`,
    );
  } else if (a === "warm_family") {
    layers.push(
      `<path d="M0 ${H * 0.18} C ${W * 0.25} ${H * 0.05}, ${W * 0.45} ${H * 0.3}, ${W * 0.75} ${H * 0.16} S ${W} ${H * 0.1}, ${W} ${H * 0.1} V 0 H 0 Z" fill="${P.bg2}" opacity="0.9"/>`,
      `<circle cx="${W * 0.9}" cy="${H * 0.78}" r="${unit * 0.16}" fill="${mix(t.color_accent, "#FFFFFF", 0.55)}" opacity="0.6"/>`,
    );
  } else if (a === "luxury_minimalist") {
    const inset = Math.round(pad * 0.45);
    layers.push(`<rect x="${inset}" y="${inset}" width="${W - inset * 2}" height="${H - footerH - inset * 2}" fill="none" stroke="${P.line}" stroke-width="1.5" opacity="0.7"/>`);
  } else {
    layers.push(`<rect x="0" y="0" width="${Math.round(unit * 0.018)}" height="${H - footerH}" fill="${t.color_primary}"/>`);
  }

  // --- Photo / before-after ---------------------------------------------------
  const img: string[] = [];
  if (hasImg) {
    if (a !== "luxury_minimalist") img.push(`<rect x="${imgBox.x}" y="${imgBox.y}" width="${imgBox.w}" height="${imgBox.h}" rx="${radius}" fill="#FFFFFF" filter="url(#shadow)"/>`);
    if (split) {
      const half = imgBox.w / 2;
      img.push(
        `<g clip-path="url(#imgclip)"><image href="${escapeXml(o.imageHref!)}" x="${imgBox.x}" y="${imgBox.y}" width="${half}" height="${imgBox.h}" preserveAspectRatio="xMidYMid slice"/>`,
        `<image href="${escapeXml(o.afterImageHref!)}" x="${imgBox.x + half}" y="${imgBox.y}" width="${half}" height="${imgBox.h}" preserveAspectRatio="xMidYMid slice"/></g>`,
        `<rect x="${imgBox.x + half - 3}" y="${imgBox.y}" width="6" height="${imgBox.h}" fill="#FFFFFF"/>`,
      );
      const lab = (x: number, label: string) =>
        `<rect x="${x}" y="${imgBox.y + imgBox.h - unit * 0.075}" width="${unit * 0.16}" height="${unit * 0.05}" rx="${unit * 0.025}" fill="#000" opacity="0.55"/><text x="${x + unit * 0.08}" y="${imgBox.y + imgBox.h - unit * 0.041}" text-anchor="middle" font-size="${unit * 0.026}" font-weight="700" letter-spacing="2" fill="#FFF" font-family="${bf}">${label}</text>`;
      img.push(lab(imgBox.x + unit * 0.025, "BEFORE"), lab(imgBox.x + half + unit * 0.025, "AFTER"));
    } else {
      img.push(`<image href="${escapeXml(o.imageHref!)}" x="${imgBox.x}" y="${imgBox.y}" width="${imgBox.w}" height="${imgBox.h}" preserveAspectRatio="xMidYMid slice" clip-path="url(#imgclip)"/>`);
    }
    if (a === "luxury_minimalist") {
      img.push(`<rect x="${imgBox.x}" y="${imgBox.y}" width="${imgBox.w}" height="${imgBox.h}" fill="none" stroke="${P.line}" stroke-width="1.5"/>`);
    }
  }

  // --- Kicker, icon, counter -----------------------------------------------------
  const deco: string[] = [];
  const kicker = (o.kicker ?? "").toUpperCase().slice(0, 28);
  const kickerY = hasImg && !landscape ? pad + unit * 0.045 : top - headingSize - kickerGap * 0.55;
  if (kicker) {
    const kw = Math.max(unit * 0.16, kicker.length * unit * 0.019 + unit * 0.06);
    // Left-aligned beside a photo when there is a logo, so the two never meet.
    const kx = anchor === "middle" && !(hasImg && o.logoHref) ? W / 2 - kw / 2 : textX;
    const pillFill = a === "vibrant_clinic" ? "#FFFFFF" : a === "luxury_minimalist" ? "none" : mix(t.color_accent, "#FFFFFF", a === "warm_family" ? 0.2 : 0.75);
    const pillText = a === "vibrant_clinic" ? t.color_primary : a === "luxury_minimalist" ? P.line : readableOn(pillFill, t.color_text, 4.5);
    deco.push(
      `<rect x="${kx}" y="${kickerY - unit * 0.035}" width="${kw}" height="${unit * 0.052}" rx="${a === "luxury_minimalist" ? 0 : unit * 0.026}" fill="${pillFill}" ${a === "luxury_minimalist" ? `stroke="${P.line}" stroke-width="1.5"` : ""}/>`,
      `<text x="${kx + kw / 2}" y="${kickerY}" text-anchor="middle" font-size="${unit * 0.024}" font-weight="700" letter-spacing="3" fill="${pillText}" font-family="${bf}">${escapeXml(kicker)}</text>`,
    );
  }
  const iconSize = unit * 0.07;
  const icon = a === "warm_family" ? ICONS.heart : a === "vibrant_clinic" ? ICONS.sparkle : ICONS.tooth;
  // Never over a photo or the QR code.
  if (a !== "luxury_minimalist" && !hasImg && !(landscape && o.qrSvgInner)) {
    deco.push(
      `<g transform="translate(${W - pad - iconSize} ${landscape ? H - footerH - pad - iconSize : top - headingSize * 1.25 - iconSize * 0.4}) scale(${iconSize / 100})"><path d="${icon}" fill="${a === "modern_editorial" ? t.color_accent : a === "vibrant_clinic" ? "#FFFFFF" : t.color_primary}" opacity="${a === "vibrant_clinic" ? 0.9 : 0.85}"/></g>`,
    );
  }
  if (o.total && o.total > 1) {
    deco.push(`<text x="${W - pad}" y="${H - footerH - pad * 0.5}" text-anchor="end" font-size="${unit * 0.024}" font-weight="600" fill="${ink}" opacity="0.75" font-family="${bf}">${(o.index ?? 0) + 1} / ${o.total}</text>`);
  }

  // --- Typography ------------------------------------------------------------
  let y = top;
  const text: string[] = [];
  for (const [i, l] of headLines.entries()) {
    text.push(`<text x="${tx}" y="${y + i * headingSize * 1.12}" text-anchor="${anchor}" font-size="${headingSize}" font-weight="${a === "luxury_minimalist" ? 500 : 800}" ${a === "luxury_minimalist" ? 'letter-spacing="1"' : ""} fill="${head}" font-family="${hf}">${escapeXml(l)}</text>`);
  }
  y += headLines.length * headingSize * 1.12;
  if (a === "modern_editorial" || a === "luxury_minimalist") {
    const bw = unit * (a === "luxury_minimalist" ? 0.08 : 0.12);
    text.push(`<rect x="${anchor === "middle" ? W / 2 - bw / 2 : tx}" y="${y - headingSize * 0.35}" width="${bw}" height="${a === "luxury_minimalist" ? 2 : unit * 0.01}" fill="${P.accent}"/>`);
    y += headingSize * 0.35;
  }
  y += bodySize * 0.9;
  for (const [i, l] of bodyLines.entries()) {
    text.push(`<text x="${tx}" y="${y + i * bodySize * 1.42}" text-anchor="${anchor}" font-size="${bodySize}" fill="${ink}" opacity="0.95" font-family="${bf}">${escapeXml(l)}</text>`);
  }

  // --- QR (TV / print) ---------------------------------------------------------
  if (o.qrSvgInner) {
    const q = unit * 0.2;
    const qx = landscape && hasImg ? pad : W - pad - q;
    const qy = H - footerH - pad - q;
    deco.push(`<rect x="${qx - 12}" y="${qy - 12}" width="${q + 24}" height="${q + 24}" rx="14" fill="#FFFFFF"/>`, `<svg x="${qx}" y="${qy}" width="${q}" height="${q}" viewBox="0 0 ${qrViewBox(o.qrSvgInner)}">${stripSvg(o.qrSvgInner)}</svg>`);
    deco.push(`<text x="${qx + q / 2}" y="${qy - 22}" text-anchor="middle" font-size="${unit * 0.022}" font-weight="700" fill="${ink}" font-family="${bf}">SCAN TO LEARN MORE</text>`);
  }

  // --- Watermark (border bands only; geometry is asserted below) ----------------
  const wm = o.watermark?.text?.trim() ? { ...o.watermark, text: o.watermark.text.trim().slice(0, 60) } : null;
  let wmReserve = 0;
  let wmSvg = "";
  if (wm) {
    const top = wm.position === "top_border";
    const bandH = top ? Math.round(Math.min(pad * 0.62, (hasImg ? imgBox.y : pad) - 4)) : footerH;
    const size = Math.max(14, Math.round(Math.min(bandH * 0.42, footerSize * 1.05)));
    const textW = Math.min(W * 0.4, wm.text.length * size * 0.56);
    const box: Box = top ? { x: W - pad - textW, y: 0, w: textW, h: bandH } : { x: W - pad - textW, y: H - footerH, w: textW, h: footerH };
    if (hasImg && boxesOverlap(box, imgBox)) throw new Error("Watermark would overlap the clinical photo");
    if (!top) wmReserve = textW + pad * 0.6;
    wmSvg = `<g data-role="watermark" data-box="${box.x},${box.y},${box.w},${box.h}">${top ? `<rect x="0" y="0" width="${W}" height="${bandH}" fill="${t.footerBackground}"/>` : ""}<text x="${W - pad}" y="${box.y + bandH * 0.62}" text-anchor="end" font-size="${size}" font-weight="600" letter-spacing="1" fill="${t.footerText}" opacity="0.9" font-family="${cf}">${escapeXml(wm.text)}</text></g>`;
  }

  // --- Logo + compliance footer (always legible) -------------------------------
  const logoW = unit * 0.22;
  const logo = o.logoHref
    ? `<image data-role="logo" href="${escapeXml(o.logoHref)}" x="${W - pad - logoW}" y="${pad * 0.9}" width="${logoW}" height="${unit * 0.08}" preserveAspectRatio="xMaxYMid meet"/>`
    : "";
  // Compliance text is never truncated: shrink (to a legible floor) until every word fits the band.
  const avail = W - pad * 2 - wmReserve;
  const allWords = (text: string, max: number) => {
    const out: string[] = [];
    for (const w of text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean)) {
      const last = out[out.length - 1];
      if (last !== undefined && `${last} ${w}`.length <= max) out[out.length - 1] = `${last} ${w}`;
      else out.push(w);
    }
    return out;
  };
  let fSize = footerSize;
  let footerLines = allWords(o.disclosure, Math.floor(avail / (fSize * 0.52)));
  const floor = Math.max(12, Math.round(footerH * 0.16));
  while (footerLines.length * fSize * 1.2 > footerH * 0.9 && fSize > floor) {
    fSize = Math.max(floor, fSize - 1);
    footerLines = allWords(o.disclosure, Math.floor(avail / (fSize * 0.52)));
  }
  const firstY = H - footerH / 2 - ((footerLines.length - 1) * fSize * 1.2) / 2 + fSize * 0.35;
  const footer = `<g data-role="compliance"><rect x="0" y="${H - footerH}" width="${W}" height="${footerH}" fill="${t.footerBackground}"/>${footerLines
    .map((l, i) => `<text x="${pad}" y="${Math.round(firstY + i * fSize * 1.2)}" font-size="${fSize}" fill="${t.footerText}" font-family="${cf}">${escapeXml(l)}</text>`)
    .join("")}</g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs.join("")}</defs>${layers.join("")}${img.join("")}${deco.join("")}${text.join("")}${logo}${footer}${wmSvg}${hasImg ? `<rect data-role="photo-area" data-box="${imgBox.x},${imgBox.y},${imgBox.w},${imgBox.h}" x="${imgBox.x}" y="${imgBox.y}" width="${imgBox.w}" height="${imgBox.h}" fill="none" stroke="none"/>` : ""}</svg>`;
}

function qrViewBox(svg: string): string {
  const m = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  return m ? `${m[1]} ${m[2]}` : "33 33";
}
function stripSvg(svg: string): string {
  return svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
}
