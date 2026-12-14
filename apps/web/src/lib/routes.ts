/**
 * Route access policy (pure, unit-tested). Public marketing and auth pages are
 * open; everything else needs a session. Role checks still happen in each
 * layout/action: this only stops signed-out visitors early.
 */
const PUBLIC_EXACT = new Set(["/", "/login", "/sign-in", "/favicon.ico", "/robots.txt"]);
const PUBLIC_PREFIX = ["/auth/", "/l/", "/t/", "/api/webhooks/", "/api/inngest", "/_next/"];
const PROTECTED_PREFIX = ["/studio", "/app", "/admin", "/account", "/portal"];

export type Access = "public" | "protected";

export function routeAccess(pathname: string): Access {
  const p = pathname.replace(/\/+$/, "") || "/";
  if (PUBLIC_EXACT.has(p)) return "public";
  if (PUBLIC_PREFIX.some((x) => p.startsWith(x) || `${p}/` === x)) return "public";
  if (PROTECTED_PREFIX.some((x) => p === x || p.startsWith(`${x}/`))) return "protected";
  // Connector OAuth starts/callbacks need a session (they act for a practice).
  if (p.startsWith("/api/connectors/")) return "protected";
  return "public";
}

/** Where a signed-in user lands after signing in. */
export function homeFor(user: { isSuperAdmin: boolean }): string {
  return user.isSuperAdmin ? "/admin" : "/studio";
}

/** Sign-in URL that returns the visitor to where they were going. */
export function loginRedirect(pathname: string, search = ""): string {
  const next = `${pathname}${search}`;
  return next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login";
}
