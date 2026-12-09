import "server-only";
import { MINUTES_SAVED_ASSUMPTION, valueSummary, type ContentFormat } from "@chairside/content";
import { createAdminClient } from "@/lib/supabase/admin";

/** Day-30 value summary for the founder. Every number is a count from the database except hours saved (labelled estimate). */
export async function practiceValue(practiceId: string) {
  const db = createAdminClient();
  const [{ data: billing }, { data: items }, { data: media }, { data: posts }, { data: events }, { data: audit }] = await Promise.all([
    db.schema("billing").from("practice_billing").select("state, pilot_started_at, eligible_at, conversion_triggered_at, stripe_subscription_id, plan").eq("practice_id", practiceId).single(),
    db.from("content_items").select("format, status, created_by").eq("practice_id", practiceId),
    db.from("media_assets").select("metadata_removed, anonymisation_status").eq("practice_id", practiceId),
    db.from("scheduled_posts").select("status, provider").eq("practice_id", practiceId),
    db.from("link_events").select("channel, device, visitor_hash").eq("practice_id", practiceId).neq("device", "bot").limit(50000),
    db.schema("audit").from("log").select("actor_id").eq("practice_id", practiceId).gte("occurred_at", new Date(Date.now() - 30 * 86400_000).toISOString()).limit(20000),
  ]);
  const approvedByFormat: Partial<Record<ContentFormat, number>> = {};
  for (const i of items ?? []) if (i.status === "approved") approvedByFormat[i.format as ContentFormat] = (approvedByFormat[i.format as ContentFormat] ?? 0) + 1;
  const activeUsers = new Set([...(audit ?? []).map((a) => a.actor_id), ...(items ?? []).map((i) => i.created_by)].filter(Boolean)).size;
  const ev = events ?? [];
  const started = billing?.pilot_started_at ? new Date(billing.pilot_started_at) : new Date();
  const summary = valueSummary({
    approvedByFormat,
    draftsCreated: (items ?? []).length,
    photosProcessed: (media ?? []).length,
    metadataStripped: (media ?? []).filter((m) => Object.values((m.metadata_removed ?? {}) as Record<string, boolean>).some(Boolean)).length,
    postsPublished: (posts ?? []).filter((p) => p.status === "published" && p.provider !== "sandbox").length,
    linkClicks: ev.filter((e) => e.channel === "link").length,
    qrScans: ev.filter((e) => e.channel === "qr").length,
    uniqueVisitors: new Set(ev.map((e) => e.visitor_hash).filter(Boolean)).size,
    activeUsers,
    daysInPilot: Math.floor((Date.now() - started.getTime()) / 86400_000),
  });
  return {
    billing,
    summary,
    approvedByFormat,
    simulatedPosts: (posts ?? []).filter((p) => p.status === "published" && p.provider === "sandbox").length,
    photosConfirmed: (media ?? []).filter((m) => m.anonymisation_status === "confirmed").length,
    assumptions: MINUTES_SAVED_ASSUMPTION,
  };
}
