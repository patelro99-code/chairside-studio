import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { parseColor } from "@chairside/brand";
import { PAPER, type ContentBody, type PaperSize } from "./formats";
import type { ResolvedTheme } from "./theme";

/**
 * Print-ready leaflet PDF. Uses the brand's PRINT fallback families mapped to
 * PDF base-14 fonts (Helvetica / Times), so text is selectable and embeds
 * nothing licence-restricted. 3 mm bleed on the coloured bands; trim box set.
 */

const MM = 72 / 25.4;
const BLEED = 3 * MM;

function col(hex: string) {
  const c = parseColor(hex) ?? { r: 0, g: 0, b: 0 };
  return rgb(c.r / 255, c.g / 255, c.b / 255);
}

function isSerif(fallback?: string, family?: string): boolean {
  return /times|georgia|serif/i.test(fallback ?? "") && !/sans/i.test(fallback ?? "") ? true : /playfair|garamond|lora|merriweather|baskerville|fraunces/i.test(family ?? "");
}

function wrapByWidth(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(test, size) > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

/** pdf-lib standard fonts are WinAnsi: replace characters they can't encode. */
export function winAnsiSafe(s: string): string {
  return s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7E -ÿ£€•]/g, "");
}

export interface LeafletOptions {
  paper: PaperSize;
  theme: ResolvedTheme;
  practiceName: string;
  disclosure: string;
  qrPng?: Uint8Array | null;
  qrLabel?: string | null;
  imageJpeg?: Uint8Array | null;
  logoPng?: Uint8Array | null;
}

export async function renderLeafletPdf(b: ContentBody, o: LeafletOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(winAnsiSafe(b.title));
  doc.setAuthor(winAnsiSafe(o.practiceName));
  doc.setCreator("Chairside Studio");
  doc.setProducer("Chairside Studio");
  const { width: W, height: H } = PAPER[o.paper];
  const t = o.theme;
  const serifHead = isSerif(t.heading_font_print_fallback, t.heading_font);
  const serifBody = isSerif(t.body_font_print_fallback, t.body_font);
  const fHead = await doc.embedFont(serifHead ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
  const fBody = await doc.embedFont(serifBody ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
  const scale = W / PAPER.A4.width;
  const margin = 18 * MM * Math.max(0.75, scale);

  let page: PDFPage = doc.addPage([W + BLEED * 2, H + BLEED * 2]);
  page.setTrimBox(BLEED, BLEED, W, H);
  page.setBleedBox(0, 0, W + BLEED * 2, H + BLEED * 2);
  const X = (x: number) => x + BLEED;
  const Y = (y: number) => H - y + BLEED; // y measured from top of trim

  const paint = (p: PDFPage) => p.drawRectangle({ x: 0, y: 0, width: W + BLEED * 2, height: H + BLEED * 2, color: col(t.color_surface) });
  paint(page);

  // Header band (bleeds off top and sides)
  const headerH = 46 * MM * scale;
  page.drawRectangle({ x: 0, y: Y(headerH), width: W + BLEED * 2, height: headerH + BLEED, color: col(t.headerBackground) });
  let logo: PDFImage | null = null;
  if (o.logoPng) logo = await doc.embedPng(o.logoPng).catch(() => null);
  if (logo) {
    const lh = 12 * MM * scale;
    const lw = Math.min((logo.width / logo.height) * lh, W * 0.4);
    page.drawImage(logo, { x: X(margin), y: Y(margin * 0.6 + lh), width: lw, height: lh });
  } else {
    page.drawText(winAnsiSafe(o.practiceName), { x: X(margin), y: Y(margin * 0.6 + 10 * scale), size: 11 * scale, font: fHead, color: col(t.headerText) });
  }
  const titleSize = 24 * scale;
  const titleLines = wrapByWidth(winAnsiSafe(b.title), fHead, titleSize, W - margin * 2);
  titleLines.slice(0, 2).forEach((l, i) =>
    page.drawText(l, { x: X(margin), y: Y(headerH - margin * 0.55 - (titleLines.length - 1 - i) * titleSize * 1.15), size: titleSize, font: fHead, color: col(t.headerText) }),
  );

  let cursor = headerH + 10 * MM * scale;
  if (o.imageJpeg) {
    const img = await doc.embedJpg(o.imageJpeg).catch(() => null);
    if (img) {
      const iw = W - margin * 2;
      const ih = Math.min(iw * (img.height / img.width), H * 0.3);
      page.drawImage(img, { x: X(margin), y: Y(cursor + ih), width: iw, height: ih });
      cursor += ih + 8 * MM * scale;
    }
  }

  const footerH = 20 * MM * scale;
  const bodySize = 10.5 * Math.max(0.85, scale);
  const headSize = 14 * scale;
  const colW = W - margin * 2 - (o.qrPng ? 0 : 0);
  const bottomLimit = H - footerH - (o.qrPng ? 34 * MM * scale : 8 * MM);

  const drawFooter = (p: PDFPage) => {
    p.drawRectangle({ x: 0, y: 0, width: W + BLEED * 2, height: footerH + BLEED, color: col(t.footerBackground) });
    // Never truncated: shrink to a 6 pt floor until the whole disclosure fits in three lines.
    let size = 8 * Math.max(0.85, scale);
    let lines = wrapByWidth(winAnsiSafe(o.disclosure), fBody, size, W - margin * 2);
    while (lines.length > 3 && size > 6) {
      size = Math.max(6, size - 0.25);
      lines = wrapByWidth(winAnsiSafe(o.disclosure), fBody, size, W - margin * 2);
    }
    lines.forEach((l, i) => p.drawText(l, { x: X(margin), y: Y(H - footerH + 7 * MM * scale + i * size * 1.25), size, font: fBody, color: col(t.footerText) }));
  };

  for (const s of b.sections) {
    const headLines = wrapByWidth(winAnsiSafe(s.heading), fHead, headSize, colW);
    const bodyLines = wrapByWidth(winAnsiSafe(s.body), fBody, bodySize, colW);
    const need = headLines.length * headSize * 1.3 + bodyLines.length * bodySize * 1.45 + 6 * MM;
    if (cursor + need > bottomLimit && cursor > headerH + 20 * MM) {
      drawFooter(page);
      page = doc.addPage([W + BLEED * 2, H + BLEED * 2]);
      page.setTrimBox(BLEED, BLEED, W, H);
      page.setBleedBox(0, 0, W + BLEED * 2, H + BLEED * 2);
      paint(page);
      cursor = margin;
    }
    for (const l of headLines) {
      cursor += headSize * 1.3;
      page.drawText(l, { x: X(margin), y: Y(cursor), size: headSize, font: fHead, color: col(t.headingColor) });
    }
    cursor += 2;
    for (const l of bodyLines) {
      cursor += bodySize * 1.45;
      page.drawText(l, { x: X(margin), y: Y(cursor), size: bodySize, font: fBody, color: col(t.bodyColor) });
    }
    cursor += 6 * MM;
  }

  if (o.qrPng) {
    const qr = await doc.embedPng(o.qrPng);
    const q = 26 * MM * scale;
    page.drawImage(qr, { x: X(W - margin - q), y: Y(H - footerH - 4 * MM - q), width: q, height: q });
    if (o.qrLabel) {
      const lines = wrapByWidth(winAnsiSafe(o.qrLabel), fBody, bodySize, W - margin * 3 - q);
      lines.slice(0, 3).forEach((l, i) => page.drawText(l, { x: X(margin), y: Y(H - footerH - 4 * MM - q + 6 * MM + i * bodySize * 1.4), size: bodySize, font: fHead, color: col(t.headingColor) }));
    }
  }
  drawFooter(page);
  return doc.save();
}
