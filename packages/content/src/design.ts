import { contrastRatio, parseColor, toHex } from "@chairside/brand";
import { FORMATS, type ContentFormat, type Frame } from "./formats";
import type { Aesthetic } from "./orchestrator";
import type { ResolvedTheme } from "./theme";

/**
 * Agency-style SVG designs in four aesthetics. Every design is derived from
 * the practice's resolved theme (brand colours + legibility-safe footer), so
 * compliance copy is always readable whatever the aesthetic.
 */

export function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** Greedy wrap by average glyph width (fonts are proportional; this is a layout estimate). */
export function wrap(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > maxChars) {
      if (line) lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else line = `${line} ${w}`.trim();
  }
  if (line && lines.length < maxLines) lines.push(line);
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, "…");
  return lines;
}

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
  const footerSize = Math.max(17, Math.round(footerH * 0.28));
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
  const imgBox = landscape
    ? { x: Math.round(W * 0.52), y: pad, w: Math.round(W * 0.48) - pad, h: H - footerH - pad * 2 }
    : { x: pad, y: pad + Math.round(unit * 0.09), w: W - pad * 2, h: Math.round((H - footerH) * 0.44) };
  const textX = landscape ? pad : pad;
  const textW = landscape ? (hasImg ? Math.round(W * 0.52) - pad * 2 : W - pad * 2) : W - pad * 2;
  const headingSize = Math.round(unit * (landscape ? 0.082 : hasImg ? 0.068 : 0.085) * (a === "luxury_minimalist" ? 0.92 : 1));
  const bodySize = Math.round(headingSize * (a === "luxury_minimalist" ? 0.48 : 0.5));
  const headLines = wrap(frame.heading, Math.max(10, Math.floor(textW / (headingSize * 0.56))), 3);
  const bodyLines = wrap(frame.body, Math.max(16, Math.floor(textW / (bodySize * 0.52))), landscape ? 5 : hasImg ? 5 : 8);
  const anchor = a === "luxury_minimalist" && !landscape ? "middle" : "start";
  // Vertical layout: heading baseline `top`; text-only designs centre the block in the space.
  const blockH = headLines.length * headingSize * 1.12 + headingSize * 0.35 + bodySize * 0.9 + bodyLines.length * bodySize * 1.42;
  const kickerGap = unit * 0.075;
  let top: number;
  if (landscape) top = pad + unit * 0.06 + kickerGap + headingSize;
  else if (hasImg) top = imgBox.y + imgBox.h + Math.round(unit * 0.09);
  else {
    const areaTop = pad + unit * 0.08;
    const areaBottom = H - footerH - pad - (o.qrSvgInner ? unit * 0.25 : unit * 0.05);
    top = Math.max(areaTop + kickerGap + headingSize, areaTop + (areaBottom - areaTop - blockH) / 2 + headingSize);
  }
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
    layers.push(
      `<rect x="0" y="0" width="${Math.round(unit * 0.018)}" height="${H - footerH}" fill="${t.color_primary}"/>`,
      `<rect x="${W - pad * 2.2}" y="${pad * 0.9}" width="${pad * 1.2}" height="${pad * 1.2}" fill="none" stroke="${P.line}" stroke-width="3"/>`,
    );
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
  const kickerY = landscape ? pad + unit * 0.06 : hasImg ? pad + unit * 0.045 : top - headingSize - kickerGap * 0.55;
  if (kicker) {
    const kw = Math.max(unit * 0.16, kicker.length * unit * 0.019 + unit * 0.06);
    const kx = anchor === "middle" ? W / 2 - kw / 2 : textX;
    const pillFill = a === "vibrant_clinic" ? "#FFFFFF" : a === "luxury_minimalist" ? "none" : mix(t.color_accent, "#FFFFFF", a === "warm_family" ? 0.2 : 0.75);
    const pillText = a === "vibrant_clinic" ? t.color_primary : a === "luxury_minimalist" ? P.line : readableOn(pillFill, t.color_text, 4.5);
    deco.push(
      `<rect x="${kx}" y="${kickerY - unit * 0.035}" width="${kw}" height="${unit * 0.052}" rx="${a === "luxury_minimalist" ? 0 : unit * 0.026}" fill="${pillFill}" ${a === "luxury_minimalist" ? `stroke="${P.line}" stroke-width="1.5"` : ""}/>`,
      `<text x="${kx + kw / 2}" y="${kickerY}" text-anchor="middle" font-size="${unit * 0.024}" font-weight="700" letter-spacing="3" fill="${pillText}" font-family="${bf}">${escapeXml(kicker)}</text>`,
    );
  }
  const iconSize = unit * 0.07;
  const icon = a === "warm_family" ? ICONS.heart : a === "vibrant_clinic" ? ICONS.sparkle : ICONS.tooth;
  if (a !== "luxury_minimalist") {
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
  const logo = o.logoHref
    ? `<image href="${escapeXml(o.logoHref)}" x="${pad}" y="${H - footerH - unit * 0.075 - pad * 0.3}" width="${unit * 0.22}" height="${unit * 0.06}" preserveAspectRatio="xMinYMid meet"/>`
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

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs.join("")}</defs>${layers.join("")}${img.join("")}${deco.join("")}${text.join("")}${o.qrSvgInner ? "" : logo}${footer}${wmSvg}${hasImg ? `<rect data-role="photo-area" data-box="${imgBox.x},${imgBox.y},${imgBox.w},${imgBox.h}" x="${imgBox.x}" y="${imgBox.y}" width="${imgBox.w}" height="${imgBox.h}" fill="none" stroke="none"/>` : ""}</svg>`;
}

function qrViewBox(svg: string): string {
  const m = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  return m ? `${m[1]} ${m[2]}` : "33 33";
}
function stripSvg(svg: string): string {
  return svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
}
