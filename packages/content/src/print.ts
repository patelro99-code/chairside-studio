import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { parseColor } from "@chairside/brand";
import { PAPER, type ContentBody, type PaperSize } from "./formats";
import { wrapWords } from "./phone";
import type { ResolvedTheme } from "./theme";
import { keepLetters, ttfReader } from "./ttf";

/**
 * Print-ready leaflet PDF: 3 mm bleed on the coloured bands, trim box set. The practice's own fonts are embedded
 * (used letters only) when the caller passes them. Text never shrinks to fit: a long leaflet runs to another page.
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
  const words = wrapWords(text);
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

const QR_NOTE = "Scan for more";

export interface LeafletOptions {
  paper: PaperSize;
  theme: ResolvedTheme;
  practiceName: string;
  disclosure: string;
  qrPng?: Uint8Array | null;
  qrLabel?: string | null;
  imageJpeg?: Uint8Array | null;
  logoPng?: Uint8Array | null;
  /** TrueType files to embed. Without them the PDF names Helvetica or Times and relies on the printer having it. */
  fonts?: { heading: Uint8Array; body: Uint8Array } | null;
  /** Printed small in the footer once approved, for example "Approved December 2026 · Version 3f9a1c". */
  approvedNote?: string | null;
}

/** Body, heading and footer sizes in points. */
export const PRINT_SIZES: Record<PaperSize, { body: number; heading: number; title: number; footer: number }> = {
  A4: { body: 14, heading: 18, title: 26, footer: 11 },
  LETTER: { body: 14, heading: 18, title: 26, footer: 11 },
  A5: { body: 12, heading: 15, title: 20, footer: 11 },
};

export async function renderLeafletPdf(b: ContentBody, o: LeafletOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(winAnsiSafe(b.title));
  doc.setAuthor(winAnsiSafe(o.practiceName));
  doc.setCreator("Arc");
  doc.setProducer("Arc");
  const { width: W, height: H } = PAPER[o.paper];
  const t = o.theme;
  const serifHead = isSerif(t.heading_font_print_fallback, t.heading_font);
  const serifBody = isSerif(t.body_font_print_fallback, t.body_font);
  let fHead: PDFFont;
  let fBody: PDFFont;
  if (o.fonts) {
    doc.registerFontkit(ttfReader as unknown as Parameters<PDFDocument["registerFontkit"]>[0]);
    const words = winAnsiSafe([b.title, o.practiceName, o.disclosure, o.approvedNote ?? "", o.qrLabel ?? "", QR_NOTE, ...b.sections.flatMap((x) => [x.heading, x.body])].join(" "));
    fHead = await doc.embedFont(keepLetters(o.fonts.heading, words));
    fBody = await doc.embedFont(keepLetters(o.fonts.body, words));
  } else {
    fHead = await doc.embedFont(serifHead ? StandardFonts.TimesRomanBold : StandardFonts.HelveticaBold);
    fBody = await doc.embedFont(serifBody ? StandardFonts.TimesRoman : StandardFonts.Helvetica);
  }
  const scale = W / PAPER.A4.width;
  const margin = 18 * MM * Math.max(0.75, scale);

  const X = (x: number) => x + BLEED;
  const Y = (y: number) => H - y + BLEED; // y measured from top of trim
  const colW = W - margin * 2;
  const size = PRINT_SIZES[o.paper];
  const LEAD = 1.45;

  const newPage = (): PDFPage => {
    const p = doc.addPage([W + BLEED * 2, H + BLEED * 2]);
    p.setTrimBox(BLEED, BLEED, W, H);
    p.setBleedBox(0, 0, W + BLEED * 2, H + BLEED * 2);
    p.drawRectangle({ x: 0, y: 0, width: W + BLEED * 2, height: H + BLEED * 2, color: col(t.color_surface) });
    return p;
  };

  // Footer: never cut and never smaller; the band grows to hold every line.
  const footLines = [o.disclosure, o.approvedNote].filter((x): x is string => Boolean(x?.trim())).flatMap((x) => wrapByWidth(winAnsiSafe(x), fBody, size.footer, colW));
  const footerH = Math.max(14 * MM, footLines.length * size.footer * 1.3 + 7 * MM);
  const drawFooter = (p: PDFPage) => {
    p.drawRectangle({ x: 0, y: 0, width: W + BLEED * 2, height: footerH + BLEED, color: col(t.footerBackground) });
    footLines.forEach((l, i) => p.drawText(l, { x: X(margin), y: Y(H - footerH + 3.5 * MM + size.footer * (0.9 + i * 1.3)), size: size.footer, font: fBody, color: col(t.footerText) }));
  };

  let page = newPage();
  // Header band (bleeds off top and sides). It grows with a long title.
  const titleLines = wrapByWidth(winAnsiSafe(b.title), fHead, size.title, colW);
  const nameH = 12 * MM * scale;
  const headerH = margin * 0.6 + nameH + 4 * MM * scale + titleLines.length * size.title * 1.15 + 5 * MM * scale;
  page.drawRectangle({ x: 0, y: Y(headerH), width: W + BLEED * 2, height: headerH + BLEED, color: col(t.headerBackground) });
  let logo: PDFImage | null = null;
  if (o.logoPng) logo = await doc.embedPng(o.logoPng).catch(() => null);
  if (logo) {
    const fit = Math.min(nameH / logo.height, (W * 0.4) / logo.width);
    page.drawImage(logo, { x: X(margin), y: Y(margin * 0.6 + logo.height * fit), width: logo.width * fit, height: logo.height * fit });
  } else {
    page.drawText(winAnsiSafe(o.practiceName), { x: X(margin), y: Y(margin * 0.6 + 12), size: 12, font: fHead, color: col(t.headerText) });
  }
  titleLines.forEach((l, i) =>
    page.drawText(l, { x: X(margin), y: Y(headerH - 6 * MM * scale - (titleLines.length - 1 - i) * size.title * 1.15), size: size.title, font: fHead, color: col(t.headerText) }),
  );

  let cursor = headerH + 6 * MM * scale;
  if (o.imageJpeg) {
    const img = await doc.embedJpg(o.imageJpeg).catch(() => null);
    if (img) {
      const fit = Math.min(colW / img.width, (H * 0.3) / img.height);
      page.drawImage(img, { x: X(margin), y: Y(cursor + img.height * fit), width: img.width * fit, height: img.height * fit });
      cursor += img.height * fit + 5 * MM * scale;
    }
  }

  const bottomLimit = H - footerH - 4 * MM;
  const gap = 4 * MM;
  const turnPage = () => {
    drawFooter(page);
    page = newPage();
    cursor = margin;
  };
  const measure = (s: { heading: string; body: string }, width: number) => {
    const head = wrapByWidth(winAnsiSafe(s.heading), fHead, size.heading, width);
    const text = wrapByWidth(winAnsiSafe(s.body), fBody, size.body, width);
    return { head, text, height: head.length * size.heading * 1.25 + text.length * size.body * LEAD + 2 };
  };
  const draw = (m: ReturnType<typeof measure>) => {
    for (const l of m.head) {
      cursor += size.heading * 1.25;
      page.drawText(l, { x: X(margin), y: Y(cursor), size: size.heading, font: fHead, color: col(t.headingColor) });
    }
    cursor += 2;
    for (const l of m.text) {
      if (cursor + size.body * LEAD > bottomLimit) turnPage();
      cursor += size.body * LEAD;
      page.drawText(l, { x: X(margin), y: Y(cursor), size: size.body, font: fBody, color: col(t.bodyColor) });
    }
    cursor += gap;
  };

  // The QR code sits beside the last section, which is the next step.
  const q = 26 * MM * Math.max(0.85, scale);
  const besideQr = o.qrPng ? b.sections.at(-1) : undefined;
  for (const s of besideQr ? b.sections.slice(0, -1) : b.sections) {
    const m = measure(s, colW);
    // Keep a section together unless it is longer than half a page.
    const together = m.height < H / 2 ? m.height : m.head.length * size.heading * 1.25 + size.body * LEAD * 3;
    if (cursor + together > bottomLimit) turnPage();
    draw(m);
  }
  if (o.qrPng) {
    const qr = await doc.embedPng(o.qrPng);
    const last = besideQr ?? { heading: "", body: o.qrLabel ?? "" };
    const label = o.qrLabel && !last.body.includes(o.qrLabel) ? ` ${o.qrLabel}` : "";
    const m = measure({ heading: last.heading, body: last.body + label }, colW - q - 6 * MM);
    const blockH = Math.max(q + size.footer * 1.6, m.height);
    if (cursor + blockH > bottomLimit) turnPage();
    const top = cursor + 2 * MM;
    page.drawImage(qr, { x: X(W - margin - q), y: Y(top + q), width: q, height: q });
    const noteW = fBody.widthOfTextAtSize(QR_NOTE, size.footer);
    page.drawText(QR_NOTE, { x: X(W - margin - q / 2 - noteW / 2), y: Y(top + q + size.footer * 1.1), size: size.footer, font: fBody, color: col(t.bodyColor) });
    draw(m);
  }
  drawFooter(page);
  return doc.save();
}
