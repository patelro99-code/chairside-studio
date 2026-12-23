/** Public base URL of this deployment, for links in emails and redirects. */
export function appUrl(): string {
  // Tolerate values pasted with formatting, e.g. "[https://x](https://x)", quotes or backticks.
  const raw = process.env.APP_URL ?? "";
  const match = raw.match(/https?:\/\/[^\s\])"'`<>]+/);
  const explicit = match?.[0].replace(/\/+$/, "");
  if (explicit) return explicit;
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  return "http://localhost:3000";
}

// Never a real host: it only gives relative paths something to be read against.
const HERE = "http://this-site.invalid";
const hasControl = (s: string) => /[\u0000-\u001f\u007f]/.test(s);

/**
 * Only allow a path inside this site (prevents open redirects). Browsers drop tabs and newlines, treat "\" as "/" and
 * tidy up "/..//", so the value is read the way a browser reads it, and what comes back is that tidied path.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.includes("\\") || hasControl(next)) return fallback;
  let url: URL;
  let path: string;
  try {
    url = new URL(next, HERE);
    path = decodeURIComponent(url.pathname);
  } catch {
    return fallback;
  }
  if (url.origin !== HERE || url.pathname.startsWith("//") || path.startsWith("//") || path.includes("\\") || hasControl(path)) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}
