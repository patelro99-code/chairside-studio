import { phoneParts } from "./phone";
import { type ContentBody, type ContentFormat, type Frame } from "./formats";
import type { ResolvedTheme } from "./theme";

/**
 * Deterministic SVG renderer for social posts, carousel slides, stories and
 * video frames. SVG keeps text crisp and lets the server rasterise to PNG
 * (sharp) and the browser draw frames for video export with the same layout.
 */

import { aestheticFor, escapeXml, renderDesignSvg, sharedHeadline, wrap, type SharedHeadline, type Watermark } from "./design";
import type { Aesthetic } from "./orchestrator";

export { escapeXml, wrap };

export interface RenderOptions {
  format: ContentFormat;
  theme: ResolvedTheme;
  practiceName: string;
  disclosure: string;
  /** data: URL or absolute URL of the (anonymised) photo for this frame. */
  imageHref?: string | null;
  /** Second photo: renders a before/after split with imageHref as "before". */
  afterImageHref?: string | null;
  logoHref?: string | null;
  qrSvgInner?: string | null;
  aesthetic?: Aesthetic | null;
  kicker?: string | null;
  index?: number;
  total?: number;
  watermark?: Watermark | null;
  headline?: SharedHeadline | null;
}

/** One frame of any visual format, in the asset's aesthetic (defaults from the Brand Kit style). */
export function renderFrameSvg(frame: Frame, o: RenderOptions): string {
  return renderDesignSvg(frame, {
    ...o,
    aesthetic: o.aesthetic ?? aestheticFor(o.theme.style_preset),
  });
}

/** Every frame of one piece, with the headline the same size and in the same place on each. */
export function renderFrameSet(frames: Frame[], options: (i: number) => RenderOptions): string[] {
  const all = frames.map((frame, i) => ({ frame, o: options(i) }));
  if (!all.length) return [];
  const { format, aesthetic, theme } = all[0].o;
  const headline = sharedHeadline(
    all.map(({ frame, o }) => ({ frame, hasImage: Boolean(o.imageHref), hasQr: Boolean(o.qrSvgInner), hasLogo: Boolean(o.logoHref) })),
    { format, aesthetic: aesthetic ?? aestheticFor(theme.style_preset) },
  );
  return all.map(({ frame, o }) => renderFrameSvg(frame, { ...o, headline }));
}

/** Frames to render for a format (posts become one frame from the hook). */
export function framesFor(format: ContentFormat, b: ContentBody): Frame[] {
  if (format === "social_post") return [{ heading: b.hook || b.title, body: b.frames[1]?.body ?? b.sections[0]?.body ?? "" }];
  return b.frames.length ? b.frames : [{ heading: b.hook || b.title, body: b.sections[0]?.body ?? "" }];
}

/** Email-safe newsletter HTML (tables, inline styles, 600px). */
export function renderNewsletterHtml(b: ContentBody, theme: ResolvedTheme, opts: { practiceName: string; disclosure: string; link?: string | null; logoHref?: string | null }): string {
  const e = escapeXml;
  const sections = b.sections
    .map(
      (s) => `<tr><td style="padding:0 32px 20px"><h2 style="margin:0 0 8px;font:700 20px ${e(theme.heading_font)},Arial,sans-serif;color:${theme.headingColor}">${e(s.heading)}</h2>
      <p style="margin:0;font:16px/1.55 ${e(theme.body_font)},Arial,sans-serif;color:${theme.bodyColor}">${phoneParts(s.body).map((x) => (x.tel ? `<a href="${x.tel}" style="color:inherit">${e(x.text)}</a>` : e(x.text))).join("")}</p></td></tr>`,
    )
    .join("");
  const cta = opts.link
    ? `<tr><td style="padding:8px 32px 28px"><a href="${e(opts.link)}" style="display:inline-block;background:${theme.headerBackground};color:${theme.headerText};padding:12px 20px;border-radius:6px;font:600 16px Arial,sans-serif;text-decoration:none">${e(b.callToAction || "Find out more")}</a></td></tr>`
    : "";
  return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${e(b.title)}</title></head>
<body style="margin:0;background:#f4f4f4"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 8px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:${theme.color_surface}">
<tr><td style="padding:28px 32px 8px">${opts.logoHref ? `<img src="${e(opts.logoHref)}" alt="${e(opts.practiceName)}" height="40" style="display:block;height:40px">` : `<strong style="font:700 18px Arial,sans-serif;color:${theme.headingColor}">${e(opts.practiceName)}</strong>`}</td></tr>
<tr><td style="padding:8px 32px 20px"><h1 style="margin:0;font:700 28px ${e(theme.heading_font)},Arial,sans-serif;color:${theme.headingColor}">${e(b.title)}</h1></td></tr>
${sections}${cta}
<tr><td style="padding:16px 32px;background:${theme.footerBackground};color:${theme.footerText};font:12px/1.5 Arial,sans-serif">${e(opts.disclosure)}</td></tr>
</table></td></tr></table></body></html>`;
}
