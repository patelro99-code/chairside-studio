/**
 * SSRF guard for fetching practice websites. A practice types a URL; the
 * server fetches it. Without this, someone could point the fetcher at
 * internal addresses (cloud metadata, localhost, private networks).
 */

export type Resolver = (hostname: string) => Promise<string[]>;

export class UnsafeUrlError extends Error {}

export function normaliseWebsiteUrl(input: string): URL {
  let s = input.trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    throw new UnsafeUrlError("That doesn't look like a website address.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new UnsafeUrlError("Only http and https websites are supported.");
  if (url.username || url.password) throw new UnsafeUrlError("Website addresses can't contain a username or password.");
  if (url.port && !["80", "443"].includes(url.port)) throw new UnsafeUrlError("Only standard web ports are allowed.");
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || host.endsWith(".local") || host.endsWith(".internal") || host === "localhost") {
    throw new UnsafeUrlError("Enter a public website address.");
  }
  url.hash = "";
  return url;
}

export function isPrivateAddress(ip: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.replace(/^::ffff:/i, ""));
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  return (
    v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80") ||
    v6.startsWith("ff") || v6.startsWith("64:ff9b") || v6.startsWith("2001:db8")
  );
}

/** Throws unless every address the hostname resolves to is public. */
export async function assertPublicHost(url: URL, resolve: Resolver): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = /^[\d.]+$|:/.test(host) ? [host] : await resolve(host);
  if (addresses.length === 0) throw new UnsafeUrlError("That website could not be found.");
  if (addresses.some(isPrivateAddress)) throw new UnsafeUrlError("That address points to a private network.");
}
