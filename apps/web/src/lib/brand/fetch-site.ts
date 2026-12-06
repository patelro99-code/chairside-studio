import "server-only";
import { lookup } from "node:dns/promises";
import {
  assertPublicHost,
  buildBrandSuggestion,
  extractFromHtml,
  normaliseWebsiteUrl,
  UnsafeUrlError,
  type BrandSuggestion,
  type SocialNetwork,
  type WeightedColor,
} from "@chairside/brand";
import { logoPalette } from "./logo-palette";

const MAX_BYTES = 1_500_000;
const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;
const USER_AGENT = "ChairsideStudioBrandBot/1.0 (+brand kit import; contact via practice)";

const resolveAll = async (host: string) => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/**
 * Fetch a public URL with SSRF protection: http(s) only, standard ports,
 * every hop's DNS checked against private ranges, manual redirects, size
 * and time limits.
 */
export async function safeFetch(
  input: string | URL,
  accept: "html" | "css" | "image",
): Promise<{ url: URL; contentType: string; body: Uint8Array }> {
  let url = typeof input === "string" ? normaliseWebsiteUrl(input) : input;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicHost(url, resolveAll);
    const res = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "user-agent": USER_AGENT,
        accept: accept === "html" ? "text/html,*/*;q=0.5" : accept === "css" ? "text/css,*/*;q=0.5" : "image/*",
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new UnsafeUrlError("The website redirected without a destination.");
      url = normaliseWebsiteUrl(new URL(location, url).toString());
      continue;
    }
    if (!res.ok) throw new UnsafeUrlError(`The website answered with an error (${res.status}).`);

    const contentType = res.headers.get("content-type") ?? "";
    const okType =
      accept === "html" ? /text\/html|application\/xhtml/i.test(contentType)
      : accept === "css" ? /text\/css|text\/plain/i.test(contentType) || contentType === ""
      : /^image\//i.test(contentType);
    if (!okType) throw new UnsafeUrlError(`Unexpected content type ${contentType || "(none)"}.`);

    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) throw new UnsafeUrlError("That page is too large to import.");

    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BYTES) {
          await reader.cancel();
          throw new UnsafeUrlError("That page is too large to import.");
        }
        chunks.push(value);
      }
    }
    const body = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      body.set(c, offset);
      offset += c.byteLength;
    }
    return { url, contentType, body };
  }
  throw new UnsafeUrlError("Too many redirects.");
}

export interface SiteImport {
  suggestion: BrandSuggestion;
  finalUrl: string;
  logo: { bytes: Uint8Array; contentType: string; sourceUrl: string } | null;
  warnings: string[];
}

/** Website (+ handles) -> Brand Kit suggestion. Never throws for partial failures. */
export async function importBrandFromWebsite(opts: {
  websiteUrl?: string | null;
  handles?: Partial<Record<SocialNetwork, string>>;
  locale: string;
  extraLogoColors?: WeightedColor[];
}): Promise<SiteImport> {
  const warnings: string[] = [];
  let site = null;
  const stylesheets: string[] = [];
  let logo: SiteImport["logo"] = null;
  let finalUrl = "";

  if (opts.websiteUrl) {
    const page = await safeFetch(opts.websiteUrl, "html");
    finalUrl = page.url.toString();
    site = extractFromHtml(new TextDecoder().decode(page.body), finalUrl);

    for (const cssUrl of site.stylesheetUrls.slice(0, 4)) {
      try {
        const css = await safeFetch(cssUrl, "css");
        stylesheets.push(new TextDecoder().decode(css.body));
      } catch (err) {
        warnings.push(`Skipped a stylesheet: ${(err as Error).message}`);
      }
    }

    for (const candidate of site.logoCandidates.slice(0, 3)) {
      try {
        const img = await safeFetch(candidate.url, "image");
        logo = { bytes: img.body, contentType: img.contentType.split(";")[0], sourceUrl: candidate.url };
        break;
      } catch (err) {
        warnings.push(`Skipped a logo image: ${(err as Error).message}`);
      }
    }
  }

  let logoColors: WeightedColor[] = [...(opts.extraLogoColors ?? [])];
  if (logo) {
    try {
      logoColors = logoColors.concat(await logoPalette(logo.bytes));
    } catch {
      warnings.push("Couldn't read colours from the logo.");
    }
  }

  const suggestion = buildBrandSuggestion({
    site,
    stylesheets,
    logoColors,
    manualHandles: opts.handles,
    locale: opts.locale,
  });
  return { suggestion, finalUrl, logo, warnings };
}
