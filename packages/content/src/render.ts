import { FORMATS, type ContentBody, type ContentFormat, type Frame } from "./formats";
import type { ResolvedTheme } from "./theme";

/**
 * Deterministic SVG renderer for social posts, carousel slides, stories and
 * video frames. SVG keeps text crisp and lets the server rasterise to PNG
 * (sharp) and the browser draw frames for video export with the same layout.
 */

export function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** Greedy wrap by average glyph width (good enough for layout; fonts are proportional). */
export function wrap(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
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
  if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
    lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, "…");
  }
  return lines;
}

export interface RenderOptions {
  format: ContentFormat;
  theme: ResolvedTheme;
  practiceName: string;
  disclosure: string;
  /** data: URL or absolute URL of the (anonymised) photo for this frame. */
  imageHref?: string | null;
  logoHref?: string | null;
  index?: number;
  total?: number;
}

export function renderFrameSvg(frame: Frame, o: RenderOptions): string {
  const spec = FORMATS[o.format];
  const W = spec.width || 1080;
  const H = spec.height || 1350;
  const t = o.theme;
  const pad = Math.round(W * 0.07);
  const landscape = W > H;
  const radius = t.style_preset === "modern_bold" ? 8 : t.style_preset === "luxury_aesthetic" ? 0 : 28;
  const headingSize = Math.round((landscape ? H : W) * (landscape ? 0.075 : 0.068));
  const bodySize = Math.round(headingSize * 0.52);
  const footerH = Math.round(H * (landscape ? 0.09 : 0.075));
  const footerSize = Math.max(18, Math.round(footerH * 0.28));
  const imgH = o.imageHref ? Math.round((H - footerH) * (landscape ? 1 : 0.48)) : 0;
  const imgW = o.imageHref && landscape ? Math.round(W * 0.48) : W;

  const textX = landscape && o.imageHref ? imgW + pad : pad;
  const textW = landscape && o.imageHref ? W - imgW - pad * 2 : W - pad * 2;
  const charsPerLineHeading = Math.max(12, Math.floor(textW / (headingSize * 0.55)));
  const charsPerLineBody = Math.max(18, Math.floor(textW / (bodySize * 0.5)));
  const headLines = wrap(frame.heading, charsPerLineHeading, 3);
  const bodyLines = wrap(frame.body, charsPerLineBody, landscape ? 6 : o.imageHref ? 6 : 10);

  let y = landscape || !o.imageHref ? pad + headingSize * 1.6 : imgH + pad + headingSize;
  const head = headLines
    .map((l, i) => `<text x="${textX}" y="${y + i * headingSize * 1.15}" font-size="${headingSize}" font-weight="700" fill="${t.headingColor}" font-family="${escapeXml(t.heading_font)}, sans-serif">${escapeXml(l)}</text>`)
    .join("");
  y += headLines.length * headingSize * 1.15 + bodySize * 0.8;
  const body = bodyLines
    .map((l, i) => `<text x="${textX}" y="${y + i * bodySize * 1.4}" font-size="${bodySize}" fill="${t.bodyColor}" font-family="${escapeXml(t.body_font)}, sans-serif">${escapeXml(l)}</text>`)
    .join("");

  const image = o.imageHref
    ? `<defs><clipPath id="ph"><rect x="0" y="0" width="${imgW}" height="${landscape ? H - footerH : imgH}" rx="${landscape ? 0 : radius}"/></clipPath></defs>
       <image href="${escapeXml(o.imageHref)}" x="0" y="0" width="${imgW}" height="${landscape ? H - footerH : imgH}" preserveAspectRatio="xMidYMid slice" clip-path="url(#ph)"/>`
    : `<rect x="${pad}" y="${pad}" width="${Math.round(W * 0.12)}" height="${Math.round(H * 0.008)}" fill="${t.color_accent}"/>`;

  const counter = o.total && o.total > 1 ? `<text x="${W - pad}" y="${pad}" text-anchor="end" font-size="${bodySize * 0.7}" fill="${t.bodyColor}" font-family="${escapeXml(t.body_font)}, sans-serif">${(o.index ?? 0) + 1}/${o.total}</text>` : "";
  const logo = o.logoHref
    ? `<image href="${escapeXml(o.logoHref)}" x="${W - pad - W * 0.22}" y="${H - footerH - pad * 0.3 - H * 0.05}" width="${W * 0.22}" height="${H * 0.05}" preserveAspectRatio="xMaxYMid meet"/>`
    : "";
  const footerLines = wrap(o.disclosure, Math.floor((W - pad * 2) / (footerSize * 0.5)), 2);
  const footer = `<rect x="0" y="${H - footerH}" width="${W}" height="${footerH}" fill="${t.footerBackground}"/>
    ${footerLines
      .map((l, i) => `<text x="${pad}" y="${H - footerH + footerH * (footerLines.length === 1 ? 0.6 : 0.4 + i * 0.36)}" font-size="${footerSize}" fill="${t.footerText}" font-family="${escapeXml(t.body_font)}, sans-serif">${escapeXml(l)}</text>`)
      .join("")}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="${t.color_surface}"/>
  ${image}${counter}${head}${body}${logo}${footer}
</svg>`;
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
      <p style="margin:0;font:16px/1.55 ${e(theme.body_font)},Arial,sans-serif;color:${theme.bodyColor}">${e(s.body)}</p></td></tr>`,
    )
    .join("");
  const cta = opts.link
    ? `<tr><td style="padding:8px 32px 28px"><a href="${e(opts.link)}" style="display:inline-block;background:${theme.footerBackground};color:${theme.footerText};padding:12px 20px;border-radius:6px;font:600 16px Arial,sans-serif;text-decoration:none">${e(b.callToAction || "Find out more")}</a></td></tr>`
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
