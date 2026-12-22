import "server-only";
import sharp from "sharp";
import { degrees, PDFDocument, rgb, StandardFonts } from "pdf-lib";

/** On-screen previews of anything not yet cleared to leave Arc: small, and marked DRAFT right across. */

export async function draftPreview(image: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(image).resize({ width: 640, height: 900, fit: "inside", withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const size = Math.round(Math.min(w, h) / 4.5);
  const line = (y: number) => `<text x="${w / 2}" y="${y}" font-family="Inter, Helvetica, Arial, sans-serif" font-weight="700" font-size="${size}" fill="#ffffff" fill-opacity="0.62" stroke="#1b2533" stroke-opacity="0.45" stroke-width="2" text-anchor="middle" transform="rotate(-24 ${w / 2} ${y})">DRAFT</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${h > w * 1.15 ? line(h * 0.32) + line(h * 0.78) : line(h * 0.62)}</svg>`;
  return sharp(data).composite([{ input: Buffer.from(svg) }]).jpeg({ quality: 72 }).toBuffer();
}

export async function draftPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const p of doc.getPages()) {
    const { width, height } = p.getSize();
    const size = width / 4;
    for (const y of [height * 0.2, height * 0.6]) p.drawText("DRAFT", { x: width * 0.12, y, size, font, color: rgb(0.6, 0.1, 0.1), opacity: 0.28, rotate: degrees(24) });
  }
  return doc.save();
}

export function draftHtml(html: string): string {
  const bar = `<div style="background:#7a1f1f;color:#fff;font:700 16px Arial,sans-serif;text-align:center;padding:10px">DRAFT: not approved, do not send</div>`;
  return /<body[^>]*>/i.test(html) ? html.replace(/<body[^>]*>/i, (m) => m + bar) : bar + html;
}
