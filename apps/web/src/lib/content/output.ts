import "server-only";
import { join } from "node:path";
// Point fontconfig at bundled fonts before sharp/librsvg initialises (Vercel has no system fonts).
process.env.FONTCONFIG_PATH ??= join(process.cwd(), "fonts");
import sharp from "sharp";
import { framesFor, LIBRARY, qrPng, qrSvg, renderFrameSvg, renderLeafletPdf, renderNewsletterHtml, type ContentFormat } from "@chairside/content";
import { buildRenderContext, dataUrl, type ContentItemRow } from "./context";

export async function frameSvgs(item: ContentItemRow, shortUrl: string | null): Promise<string[]> {
  const ctx = await buildRenderContext(item, shortUrl);
  const format = item.format as ContentFormat;
  const frames = framesFor(format, item.body);
  const imageFor = (i: number) => {
    const id = frames[i]?.imageAssetId;
    const idx = id ? item.media_asset_ids.indexOf(id) : -1;
    const img = idx >= 0 ? ctx.images[idx] : format === "social_post" ? ctx.images[0] : null;
    return img ? dataUrl(img) : null;
  };
  // Before/after split on the opening frame when two photos are attached.
  const split = !ctx.illustrative && ctx.images.length >= 2 && ["social_post", "carousel", "tv_video"].includes(format);
  const qr = format === "tv_video" && shortUrl ? await qrSvg(`${shortUrl}?q=1`, ctx.theme.color_primary) : null;
  const kicker = item.category ? LIBRARY[item.category]?.label ?? "Patient guide" : item.audience === "referring_dentists" ? "For colleagues" : "Patient guide";
  return frames.map((f, i) =>
    renderFrameSvg(f, {
      format,
      theme: ctx.theme,
      aesthetic: item.aesthetic,
      kicker: i === 0 ? kicker : null,
      practiceName: ctx.practiceName,
      disclosure: ctx.disclosure,
      imageHref: split && i === 0 ? dataUrl(ctx.images[0]) : imageFor(i),
      afterImageHref: split && i === 0 ? dataUrl(ctx.images[1]) : null,
      qrSvgInner: qr && i === frames.length - 1 ? qr : null,
      logoHref: ctx.logo ? dataUrl(ctx.logo) : null,
      watermark: ctx.watermark,
      index: i,
      total: frames.length,
    }),
  );
}

export async function framePng(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg), { density: 96 }).png({ compressionLevel: 8 }).toBuffer();
}

export async function leafletPdf(item: ContentItemRow, shortUrl: string | null): Promise<Uint8Array> {
  const ctx = await buildRenderContext(item, shortUrl);
  const logoPng = ctx.logo ? await sharp(ctx.logo.bytes).resize({ height: 240, withoutEnlargement: true }).png().toBuffer().catch(() => null) : null;
  const imageJpeg = ctx.images[0] ? await sharp(ctx.images[0].bytes).jpeg({ quality: 88 }).toBuffer() : null;
  return renderLeafletPdf(item.body, {
    paper: (item.paper_size as "A4" | "A5" | "LETTER") ?? "A4",
    theme: ctx.theme,
    practiceName: ctx.practiceName,
    disclosure: ctx.disclosure,
    qrPng: shortUrl ? await qrPng(`${shortUrl}?q=1`, ctx.theme.color_primary, 600) : null,
    qrLabel: shortUrl ? item.body.callToAction || "Scan to find out more" : null,
    logoPng,
    imageJpeg,
  });
}

export async function newsletterHtml(item: ContentItemRow, shortUrl: string | null, logoUrl: string | null): Promise<string> {
  const ctx = await buildRenderContext(item, shortUrl);
  return renderNewsletterHtml(item.body, ctx.theme, { practiceName: ctx.practiceName, disclosure: ctx.disclosure, link: shortUrl, logoHref: logoUrl });
}

export async function qrFor(item: ContentItemRow, shortUrl: string, kind: "svg" | "png"): Promise<Buffer | string> {
  const ctx = await buildRenderContext(item, shortUrl);
  return kind === "svg" ? qrSvg(`${shortUrl}?q=1`, ctx.theme.color_primary) : qrPng(`${shortUrl}?q=1`, ctx.theme.color_primary);
}
