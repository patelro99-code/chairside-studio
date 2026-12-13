import "server-only";
import { z } from "zod";
import { CANCEL_STALL_MINUTES } from "@/lib/consent-constants";
import { createAdminClient } from "@/lib/supabase/admin";

/** Master Console queue for practice "request an edit" notes (Sprint 8 · Phase 5). Founder-only callers. */

export const EDIT_STATUSES = ["open", "in_progress", "done", "declined"] as const;
export type EditStatus = (typeof EDIT_STATUSES)[number];

export interface QueueRow {
  id: string;
  practiceId: string;
  practiceName: string;
  kitId: string | null;
  kitTitle: string | null;
  itemId: string | null;
  note: string;
  status: EditStatus;
  response: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export async function listEditRequests(filter: "active" | "resolved" = "active"): Promise<QueueRow[]> {
  const db = createAdminClient();
  const { data } = await db
    .from("edit_requests")
    .select("id, practice_id, kit_id, item_id, note, status, response, created_at, resolved_at, practices(name), campaign_kits(title)")
    .in("status", filter === "active" ? ["open", "in_progress"] : ["done", "declined"])
    .order("created_at", { ascending: filter === "active" })
    .limit(200);
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
  return (data ?? []).map((r) => ({
    id: r.id as string,
    practiceId: r.practice_id as string,
    practiceName: one(r.practices as unknown as { name: string } | null)?.name ?? "—",
    kitId: (r.kit_id as string | null) ?? null,
    kitTitle: one(r.campaign_kits as unknown as { title: string } | null)?.title ?? null,
    itemId: (r.item_id as string | null) ?? null,
    note: r.note as string,
    status: r.status as EditStatus,
    response: (r.response as string | null) ?? null,
    createdAt: r.created_at as string,
    resolvedAt: (r.resolved_at as string | null) ?? null,
  }));
}

const updateSchema = z.object({ id: z.string().uuid(), status: z.enum(EDIT_STATUSES), response: z.string().trim().max(1000).optional() });

/** Respond and/or move a request along. Declining needs a reason the practice will see. */
export async function updateEditRequest(input: { id: string; status: string; response?: string }, founderId: string): Promise<{ ok: boolean; message: string }> {
  const p = updateSchema.safeParse(input);
  if (!p.success) return { ok: false, message: "Check the status and reply." };
  if (p.data.status === "declined" && !p.data.response) return { ok: false, message: "Tell the practice why it was declined." };
  const resolved = p.data.status === "done" || p.data.status === "declined";
  const { error, data } = await createAdminClient()
    .from("edit_requests")
    .update({ status: p.data.status, ...(p.data.response !== undefined ? { response: p.data.response || null } : {}), resolved_by: resolved ? founderId : null })
    .eq("id", p.data.id)
    .select("id")
    .maybeSingle();
  if (error || !data) return { ok: false, message: "Couldn't update that request." };
  return { ok: true, message: resolved ? "Resolved." : "Updated." };
}

/** Open requests per practice, for the console overview. */
export function openCounts(rows: Array<{ practiceId: string; status: EditStatus }>): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) if (r.status === "open" || r.status === "in_progress") m.set(r.practiceId, (m.get(r.practiceId) ?? 0) + 1);
  return m;
}

export interface Takedown {
  postId: string;
  practiceName: string;
  platforms: string[];
  urls: Record<string, string>;
  reason: string;
  flaggedInFlight: boolean;
  /** Cancel sent to the provider but not confirmed (stalled past the threshold). */
  cancelStalled: boolean;
}

/**
 * Posts that are live although the patient's consent was withdrawn or expired. Chairside never
 * un-publishes automatically (v1); these need a person to take them down.
 */
export async function listTakedowns(): Promise<Takedown[]> {
  const db = createAdminClient();
  const { data: kits } = await db.from("campaign_kits").select("case_id, consent_block_reason, practice_id").not("consent_blocked_at", "is", null).limit(200);
  const caseIds = [...new Set((kits ?? []).map((k) => k.case_id as string).filter(Boolean))];
  const reasonFor = new Map((kits ?? []).map((k) => [k.case_id as string, (k.consent_block_reason as string | null) ?? "Consent withdrawn"]));
  const { data: items } = caseIds.length ? await db.from("content_items").select("id, case_id").in("case_id", caseIds) : { data: [] };
  const caseOf = new Map((items ?? []).map((i) => [i.id as string, i.case_id as string]));
  const { data: flagged } = await db.from("scheduled_posts").select("id").eq("consent_flag", "published_after_revoke").limit(200);
  const postIds = new Set((flagged ?? []).map((p) => p.id as string));
  const itemIds = [...caseOf.keys()];
  const { data: posts } = itemIds.length || postIds.size
    ? await db
        .from("scheduled_posts")
        .select("id, practice_id, content_item_id, platforms, post_urls, status, consent_flag, practices(name)")
        .eq("status", "published")
        .in(itemIds.length ? "content_item_id" : "id", itemIds.length ? itemIds : [...postIds])
    : { data: [] };
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
  // Alert at once when the post is due soon (waiting would let it go live), after 2 failed attempts,
  // or once the cancel has been pending past the stall threshold.
  const now = Date.now();
  const { data: pendingRows } = await db
    .from("scheduled_posts")
    .select("id, platforms, cancel_attempts, cancel_requested_at, scheduled_for, error, practices(name)")
    .eq("status", "cancel_pending")
    .limit(200);
  const stalled = (pendingRows ?? []).filter(
    (p) =>
      Date.parse(p.scheduled_for as string) <= now + CANCEL_STALL_MINUTES * 60_000 ||
      ((p.cancel_attempts as number) ?? 0) >= 2 ||
      (p.cancel_requested_at ? Date.parse(p.cancel_requested_at as string) < now - CANCEL_STALL_MINUTES * 60_000 : true),
  );
  const stalledRows: Takedown[] = stalled.map((p) => ({
    postId: p.id as string,
    practiceName: one(p.practices as unknown as { name: string } | null)?.name ?? "—",
    platforms: (p.platforms as string[] | null) ?? [],
    urls: {},
    reason: `Cancel not yet confirmed by the social network (${(p.cancel_attempts as number) ?? 0} failed attempt(s); due ${new Date(p.scheduled_for as string).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}): check it hasn't gone live`,
    flaggedInFlight: false,
    cancelStalled: true,
  }));
  return [...stalledRows, ...(posts ?? []).map((p) => ({
    postId: p.id as string,
    practiceName: one(p.practices as unknown as { name: string } | null)?.name ?? "—",
    platforms: (p.platforms as string[] | null) ?? [],
    urls: (p.post_urls as Record<string, string> | null) ?? {},
    reason: reasonFor.get(caseOf.get(p.content_item_id as string) ?? "") ?? "Consent withdrawn",
    flaggedInFlight: p.consent_flag === "published_after_revoke",
    cancelStalled: false,
  }))];
}
