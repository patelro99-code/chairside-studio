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

/** Only allow same-site relative redirects (prevents open redirects). */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return fallback;
  return next;
}
