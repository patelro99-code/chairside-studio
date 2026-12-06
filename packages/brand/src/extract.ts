import { parse, type HTMLElement } from "node-html-parser";
import { parseColor, toHex, type WeightedColor } from "./color";

/** What we can learn about a practice's brand from its website HTML and CSS. */
export interface SiteSignals {
  title: string | null;
  description: string | null;
  themeColor: string | null;
  colors: WeightedColor[];
  fonts: { family: string; weight: number; source: "heading" | "body" | "css" | "google-fonts" }[];
  logoCandidates: { url: string; score: number; reason: string }[];
  socialHandles: Partial<Record<SocialNetwork, string>>;
  sampleCopy: string;
  stylesheetUrls: string[];
}

export type SocialNetwork = "instagram" | "facebook" | "tiktok" | "linkedin" | "youtube" | "x";

const GENERIC_FONTS = new Set([
  "serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif",
  "ui-monospace", "-apple-system", "blinkmacsystemfont", "segoe ui", "inherit", "initial", "unset", "emoji",
  "apple color emoji", "segoe ui emoji", "segoe ui symbol", "noto color emoji", "arial", "helvetica",
  "helvetica neue", "times new roman", "times", "georgia", "verdana", "tahoma", "courier new", "roboto",
]);
const ICON_FONTS = /icon|awesome|glyph|dashicons|material symbols|eicons|fa-|elementor|swiper/i;

const BRAND_VAR = /(brand|primary|main|theme|accent|secondary|highlight)/i;
const COLOR_TOKEN = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/g;

/** Extract colours (weighted) and fonts from a CSS string. */
export function extractFromCss(css: string, origin = "css"): Pick<SiteSignals, "colors" | "fonts"> {
  const colors: WeightedColor[] = [];
  const fonts: SiteSignals["fonts"] = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");

  // Custom properties: --brand-primary: #0a5c63;
  for (const m of clean.matchAll(/(--[\w-]+)\s*:\s*([^;}{]+)/g)) {
    const name = m[1];
    for (const token of m[2].match(COLOR_TOKEN) ?? []) {
      const rgb = parseColor(token);
      if (!rgb) continue;
      colors.push({ hex: toHex(rgb), weight: BRAND_VAR.test(name) ? 25 : 3, sources: [name] });
    }
  }

  // Declarations: colour/background/border on any selector
  for (const m of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = m[1].trim();
    const body = m[2];
    const important = /(^|[\s,])(body|html|header|nav|\.btn|button|a|h1|h2|\.button|\.primary|\.hero)\b/i.test(selector);
    for (const decl of body.matchAll(/(background(?:-color)?|color|border(?:-color)?|fill|stroke)\s*:\s*([^;]+)/gi)) {
      if (/var\(/.test(decl[2]) && !COLOR_TOKEN.test(decl[2])) continue;
      for (const token of decl[2].match(COLOR_TOKEN) ?? []) {
        const rgb = parseColor(token);
        if (!rgb) continue;
        const prop = decl[1].toLowerCase();
        const weight = (important ? 3 : 1) * (prop.startsWith("background") ? 2 : 1);
        colors.push({ hex: toHex(rgb), weight, sources: [`${origin}:${prop}`] });
      }
    }
    for (const f of body.matchAll(/font-family\s*:\s*([^;]+)/gi)) {
      const family = firstUsefulFont(f[1]);
      if (!family) continue;
      const isHeading = /\bh[1-3]\b|heading|title/i.test(selector);
      const isBody = /(^|[\s,])(body|html|p)\b/i.test(selector);
      fonts.push({ family, weight: isHeading || isBody ? 5 : 1, source: isHeading ? "heading" : isBody ? "body" : "css" });
    }
  }
  return { colors, fonts };
}

export function firstUsefulFont(stack: string): string | null {
  for (const raw of stack.split(",")) {
    const name = raw.trim().replace(/^["']|["']$/g, "").replace(/\s*!important$/, "").trim();
    if (!name || name.startsWith("var(")) continue;
    if (GENERIC_FONTS.has(name.toLowerCase()) || ICON_FONTS.test(name)) continue;
    return name;
  }
  return null;
}

const SOCIAL_PATTERNS: [SocialNetwork, RegExp][] = [
  ["instagram", /instagram\.com\/([A-Za-z0-9_.]{1,30})\/?(?:[?#]|$)/],
  ["facebook", /facebook\.com\/(?!sharer|share|dialog|plugins|tr\b)([A-Za-z0-9_.-]{2,80})\/?(?:[?#]|$)/],
  ["tiktok", /tiktok\.com\/@([A-Za-z0-9_.]{2,24})/],
  ["linkedin", /linkedin\.com\/(company|in)\/([A-Za-z0-9_-]{2,100})/],
  ["youtube", /youtube\.com\/(@[A-Za-z0-9_.-]{2,60}|channel\/[A-Za-z0-9_-]+|c\/[A-Za-z0-9_-]+)/],
  ["x", /(?:twitter|x)\.com\/(?!intent|share|home)([A-Za-z0-9_]{1,15})\/?(?:[?#]|$)/],
];

export function socialHandleFromUrl(url: string): [SocialNetwork, string] | null {
  for (const [network, re] of SOCIAL_PATTERNS) {
    const m = re.exec(url);
    if (!m) continue;
    if (network === "linkedin") return [network, `${m[1]}/${m[2]}`];
    if (network === "youtube") return [network, m[1]];
    if (network === "instagram" && ["p", "reel", "explore", "stories"].includes(m[1])) continue;
    return [network, network === "instagram" || network === "tiktok" || network === "x" ? `@${m[1]}` : m[1]];
  }
  return null;
}

function abs(url: string, base: string): string | null {
  try {
    const u = new URL(url, base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function text(el: HTMLElement | null | undefined): string {
  return (el?.text ?? "").replace(/\s+/g, " ").trim();
}

/** Extract brand signals from a page's HTML (inline styles and <style> blocks included). */
export function extractFromHtml(html: string, baseUrl: string): SiteSignals {
  const root = parse(html, { comment: false, blockTextElements: { script: false, noscript: false, style: true, pre: true } });
  const colors: WeightedColor[] = [];
  const fonts: SiteSignals["fonts"] = [];

  const themeColor = root.querySelector('meta[name="theme-color"]')?.getAttribute("content") ?? null;
  const themeRgb = themeColor ? parseColor(themeColor) : null;
  if (themeRgb) colors.push({ hex: toHex(themeRgb), weight: 30, sources: ["theme-color"] });
  const tile = root.querySelector('meta[name="msapplication-TileColor"]')?.getAttribute("content");
  const tileRgb = tile ? parseColor(tile) : null;
  if (tileRgb) colors.push({ hex: toHex(tileRgb), weight: 15, sources: ["tile-color"] });

  for (const style of root.querySelectorAll("style")) {
    const r = extractFromCss(style.text, "style");
    colors.push(...r.colors);
    fonts.push(...r.fonts);
  }
  for (const el of root.querySelectorAll("[style]")) {
    const r = extractFromCss(`x{${el.getAttribute("style")}}`, "inline");
    colors.push(...r.colors);
  }

  const stylesheetUrls = root
    .querySelectorAll('link[rel~="stylesheet"]')
    .map((l) => abs(l.getAttribute("href") ?? "", baseUrl))
    .filter((u): u is string => Boolean(u));

  for (const url of stylesheetUrls) {
    if (!/fonts\.googleapis\.com/.test(url)) continue;
    for (const fam of new URL(url).searchParams.getAll("family")) {
      for (const part of fam.split("|")) {
        const name = part.split(":")[0].replace(/\+/g, " ").trim();
        if (name && !ICON_FONTS.test(name)) fonts.push({ family: name, weight: 8, source: "google-fonts" });
      }
    }
  }

  // Logo candidates
  const logos: SiteSignals["logoCandidates"] = [];
  const addLogo = (src: string | undefined | null, score: number, reason: string) => {
    const u = src ? abs(src, baseUrl) : null;
    if (u && !u.startsWith("data:") && !logos.some((l) => l.url === u)) logos.push({ url: u, score, reason });
  };
  for (const img of root.querySelectorAll("img")) {
    const attrs = `${img.getAttribute("class") ?? ""} ${img.getAttribute("id") ?? ""} ${img.getAttribute("alt") ?? ""} ${img.getAttribute("src") ?? ""}`;
    const inHeader = Boolean(img.closest("header") || img.closest("nav"));
    if (/logo/i.test(attrs)) addLogo(img.getAttribute("src"), inHeader ? 10 : 7, "img marked logo");
    else if (inHeader && /\.svg(\?|$)/i.test(img.getAttribute("src") ?? "")) addLogo(img.getAttribute("src"), 5, "svg in header");
  }
  addLogo(root.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href"), 4, "apple-touch-icon");
  addLogo(root.querySelector('meta[property="og:image"]')?.getAttribute("content"), 2, "og:image");
  addLogo(root.querySelector('link[rel~="icon"]')?.getAttribute("href"), 3, "favicon");
  logos.sort((a, b) => b.score - a.score);

  // Social links
  const socialHandles: SiteSignals["socialHandles"] = {};
  for (const a of root.querySelectorAll("a[href]")) {
    const found = socialHandleFromUrl(a.getAttribute("href") ?? "");
    if (found && !socialHandles[found[0]]) socialHandles[found[0]] = found[1];
  }

  // Sample copy: headings and paragraphs from the main content, capped
  const parts: string[] = [];
  for (const el of root.querySelectorAll("main h1, main h2, main p, h1, h2, section p, article p, p")) {
    const t = text(el);
    if (t.length >= 25 && !parts.includes(t) && !/cookie|javascript|©|all rights reserved/i.test(t)) parts.push(t);
    if (parts.join(" ").length > 2500) break;
  }

  return {
    title: text(root.querySelector("title")) || null,
    description: root.querySelector('meta[name="description"]')?.getAttribute("content")?.trim() || null,
    themeColor: themeRgb ? toHex(themeRgb) : null,
    colors,
    fonts,
    logoCandidates: logos.slice(0, 6),
    socialHandles,
    sampleCopy: parts.join("\n").slice(0, 3000),
    stylesheetUrls: stylesheetUrls.filter((u) => !/fonts\.googleapis\.com/.test(u)).slice(0, 6),
  };
}

/** Pick heading and body fonts from weighted candidates. */
export function pickFonts(fonts: SiteSignals["fonts"]): { heading: string | null; body: string | null } {
  const score = new Map<string, { total: number; heading: number; body: number }>();
  for (const f of fonts) {
    const s = score.get(f.family) ?? { total: 0, heading: 0, body: 0 };
    s.total += f.weight;
    if (f.source === "heading") s.heading += f.weight;
    if (f.source === "body") s.body += f.weight;
    score.set(f.family, s);
  }
  const ranked = [...score.entries()].sort((a, b) => b[1].total - a[1].total);
  if (!ranked.length) return { heading: null, body: null };
  const body = [...ranked].sort((a, b) => b[1].body - a[1].body || b[1].total - a[1].total)[0][0];
  const headingCandidate = [...ranked].sort((a, b) => b[1].heading - a[1].heading || b[1].total - a[1].total)[0];
  const heading = headingCandidate[1].heading > 0 ? headingCandidate[0] : (ranked.find(([n]) => n !== body)?.[0] ?? body);
  return { heading, body };
}
