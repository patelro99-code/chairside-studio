import "server-only";
import type { ContentBody } from "@chairside/content";
import { recheck } from "@/lib/recheck";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Approvals and legal notices. The rules live in the database (20261223003000_signoff_notices.sql);
 * this file only calls them as the signed-in person, so the record shows who really acted.
 */

/** Database messages start with a short tag ("notice: …"); people don't need to see it. */
export const plain = (m: string) => m.replace(/^(signoff|notice|consent|protected|billing|allowance|ceiling):\s*/, "");

export interface ApproveOutcome {
  ok: boolean;
  message: string;
  /** Waiting for the practice owner to sign, or for the wording to change. */
  notice?: boolean;
}

/** Approves as whoever is signed in; the database checks who they are and what the design needs. */
export async function approveItemAsMe(itemId: string): Promise<ApproveOutcome> {
  const supabase = await createClient();
  // Approve against today's rules, not the ones in force when the draft was made. The database still decides.
  const { data: mine } = await supabase.from("content_items").select("practice_id").eq("id", itemId).maybeSingle();
  if (mine) await recheck(mine.practice_id as string, { itemId });
  const { error } = await supabase.rpc("approve_content_item", { p_item_id: itemId });
  return error ? { ok: false, message: plain(error.message), notice: error.message.startsWith("notice:") } : { ok: true, message: "Approved." };
}

/** Autopilot: no person involved. The database allows it only for green, non-clinical designs. */
export async function approveItemByAutopilot(itemId: string): Promise<ApproveOutcome> {
  const { error } = await createAdminClient().from("content_items").update({ status: "approved" }).eq("id", itemId);
  return error ? { ok: false, message: plain(error.message) } : { ok: true, message: "Approved automatically." };
}

/** The exact caption that was approved. The database refuses to post anything else. */
export function approvedCaption(item: { body: ContentBody; compliance: { disclosures?: string[] } }, limit = 2200): string {
  return [item.body.caption, (item.body.hashtags ?? []).join(" "), item.compliance.disclosures?.join(" · ")].filter(Boolean).join("\n\n").slice(0, limit);
}

/** Why this design can't leave Arc right now. Null = it can. Any error counts as a no. */
export async function exportBlock(practiceId: string, itemId: string): Promise<string | null> {
  const { data, error } = await createAdminClient().rpc("content_export_check", { p_practice_id: practiceId, p_item_id: itemId });
  if (error) return "Couldn't confirm this design is approved. Try again.";
  return typeof data === "string" && data ? plain(data) : null;
}
