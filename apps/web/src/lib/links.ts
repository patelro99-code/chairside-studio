import "server-only";
import { newSlug, validDestination, withUtm } from "@chairside/content";
import { appUrl } from "@/lib/app-url";
import { createAdminClient } from "@/lib/supabase/admin";

export function shortUrlFor(slug: string): string {
  return `${appUrl()}/l/${slug}`;
}

/** Practice-owned short link (first-party, so scans are counted without a third party). */
export async function createShortLink(p: { practiceId: string; userId: string; destination: string; label?: string | null; contentItemId?: string | null; campaign?: string }) {
  const own = new URL(appUrl()).host;
  const dest = validDestination(p.destination, own);
  if (!dest) throw new Error("Enter a valid web address (https://…).");
  const finalDest = withUtm(dest, { source: "chairside", medium: "qr_or_link", campaign: (p.campaign ?? p.label ?? "chairside").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60) || "chairside" });
  const db = createAdminClient();
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = newSlug();
    const { data, error } = await db
      .from("short_links")
      .insert({ practice_id: p.practiceId, slug, destination: finalDest, label: p.label ?? null, content_item_id: p.contentItemId ?? null, created_by: p.userId || null })
      .select("id, slug")
      .single();
    if (!error && data) return data as { id: string; slug: string };
    if (!error?.message.includes("duplicate")) throw new Error(error?.message ?? "Couldn't create link");
  }
  throw new Error("Couldn't allocate a short link, please retry.");
}
