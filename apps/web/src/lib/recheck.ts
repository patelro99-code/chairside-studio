import "server-only";
import type { ComplianceResult, LandingContent, Rating } from "@chairside/content";
import { runCompliance, ITEM_COLUMNS, type ContentItemRow } from "@/lib/content/context";
import { checkLanding, practiceFacts } from "@/lib/enquiries";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Checks a draft against today's rules and practice details, and returns the saved result.
 *
 * A draft's stored result goes out of date when the rules change, or when someone sets NHS status, adds a clinician or
 * records consent. So it's worked out again every time a draft is opened or approved, and saved only when it differs.
 *
 * It returns the row the database wrote. Never read it back with a second identical select: Next.js answers a repeated
 * GET within one page view from memory, which is how screens came to show the old result.
 */

export type Checked = { id: string; status: string; compliance: ComplianceResult; notice_rating: Rating | null; checked_fingerprint: string; checked_region: string | null };
export type CheckSubject = { itemId: string; pageId?: undefined } | { pageId: string; itemId?: undefined };
export const CHECKED_COLUMNS = "id, status, compliance, notice_rating, checked_fingerprint, checked_region";

/** Same result apart from the time it was worked out. Key order doesn't count: the database reorders keys. */
export function sameResult(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(norm) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== "evaluatedAt" && x !== undefined).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, norm(x)])) : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

export async function recheck(practiceId: string, s: CheckSubject): Promise<Checked | null> {
  const db = createAdminClient();
  const table = s.itemId ? "content_items" : "landing_pages";
  const id = (s.itemId ?? s.pageId)!;
  const { data } = await db.from(table).select(`${s.itemId ? ITEM_COLUMNS : "id, status, content, compliance"}, notice_rating, checked_fingerprint, checked_region`).eq("id", id).eq("practice_id", practiceId).maybeSingle();
  if (!data) return null;
  const row = data as unknown as Checked;
  // What was approved stays as it was approved. A change that matters withdraws the approval in the database.
  if (row.status === "approved" || row.status === "archived") return row;
  const compliance = s.itemId ? await runCompliance(data as unknown as ContentItemRow) : checkLanding((data as unknown as { content: LandingContent }).content, await practiceFacts(practiceId));
  if (row.notice_rating && sameResult(row.compliance, compliance)) return row;
  const { data: saved, error } = await db.from(table).update({ compliance, compliance_passed: compliance.passed }).eq("id", id).select(CHECKED_COLUMNS).single();
  if (error) throw new Error(`Couldn't check this draft: ${error.message}`);
  return saved as unknown as Checked;
}
