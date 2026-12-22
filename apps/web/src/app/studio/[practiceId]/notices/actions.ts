"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { signNotice, switchToCompliant, type Subject } from "@/lib/notices";
import { requirePracticeRole } from "@/lib/practice";
import { plain } from "@/lib/signoff";
import { createClient } from "@/lib/supabase/server";

export type NoticeResult = { ok: boolean; message: string };
const TEAM = ["owner", "clinician", "marketing"] as const;
const subject = z.union([z.object({ itemId: z.uuid() }).strict(), z.object({ pageId: z.uuid() }).strict()]);

function refresh(practiceId: string) {
  revalidatePath(`/studio/${practiceId}`, "layout");
  revalidatePath(`/app/${practiceId}`, "layout");
}

/** Shows the compliant wording, or (apply) switches to it. The old wording is kept on record. */
export async function switchWordingAction(practiceId: string, s: Subject, apply: boolean): Promise<NoticeResult & { changes?: Array<{ from: string; to: string }>; left?: string[] }> {
  await requirePracticeRole(practiceId, [...TEAM]);
  const p = subject.safeParse(s);
  if (!p.success) return { ok: false, message: "Not found." };
  try {
    const r = await switchToCompliant(practiceId, p.data as Subject, Boolean(apply));
    if (apply) refresh(practiceId);
    if (!r.changes.length) return { ok: false, message: "There's no ready-made wording for this one. Edit it, or fix the point below.", left: r.left };
    if (!apply) return { ok: true, message: "", changes: r.changes, left: r.left };
    return { ok: true, message: r.rating === "green" && r.passed ? "Switched. No notices left; it still needs approving." : "Switched. Something still needs a decision below." };
  } catch (e) {
    return { ok: false, message: plain((e as Error).message) };
  }
}

const signSchema = z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/), declarationId: z.number().int(), name: z.string().trim().min(3).max(120), password: z.string().min(1).max(200), agreed: z.literal(true) });

export async function signNoticeAction(practiceId: string, s: Subject, input: unknown): Promise<NoticeResult> {
  const { userId, role } = await requirePracticeRole(practiceId, ["owner"]);
  if (role !== "owner") return { ok: false, message: "Only the practice owner can sign for the practice." };
  const p = subject.safeParse(s);
  const d = signSchema.safeParse(input);
  const user = await getSessionUser();
  if (!p.success || !user?.email) return { ok: false, message: "Not found." };
  if (!d.success) return { ok: false, message: "Tick the box, type your full name and enter your password." };
  const problem = await signNotice(p.data as Subject, { ...d.data, userId, email: user.email });
  if (problem) return { ok: false, message: problem };
  refresh(practiceId);
  return { ok: true, message: "Signed. It can now be approved." };
}

export async function withdrawNoticeAction(practiceId: string, decisionId: string, reason: string | null): Promise<NoticeResult> {
  await requirePracticeRole(practiceId, [...TEAM], { allowLocked: true });
  if (!z.uuid().safeParse(decisionId).success) return { ok: false, message: "Not found." };
  const { error } = await (await createClient()).rpc("withdraw_notice", { p_decision_id: decisionId, p_reason: reason ? String(reason).slice(0, 300) : null });
  if (error) return { ok: false, message: plain(error.message) };
  refresh(practiceId);
  return { ok: true, message: "Withdrawn. The item is back in draft and queued posts are cancelled. The first record is kept." };
}

export async function savePracticePolicyAction(practiceId: string, blockRed: boolean, blockAmber: boolean): Promise<NoticeResult> {
  await requirePracticeRole(practiceId, ["owner"]);
  const { error } = await (await createClient()).rpc("set_practice_notice_policy", { p_practice_id: practiceId, p_block_red: Boolean(blockRed), p_block_amber: Boolean(blockAmber) });
  if (error) return { ok: false, message: plain(error.message) };
  refresh(practiceId);
  return { ok: true, message: "Saved." };
}
