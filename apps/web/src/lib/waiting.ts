import type { PracticeRole } from "@/lib/practice";

/** What is waiting for a decision, and what home says about it. No database here, so it can be tested. */

export type Flag = "red" | "amber" | "green";
export interface DraftState {
  status: string;
  compliance_passed: boolean;
  compliance?: { rating?: string | null } | null;
}

/** A draft that breaks a patient-protection rule counts as red. One that hasn't been rated counts as amber: someone has to look. */
export function flagOf(r: Omit<DraftState, "status">): Flag {
  if (!r.compliance_passed || r.compliance?.rating === "red") return "red";
  return r.compliance?.rating === "green" ? "green" : "amber";
}

export function statusLabel(r: DraftState): string {
  if (r.status === "approved") return "Approved";
  if (r.status === "archived") return "Archived";
  if (!r.compliance_passed) return "Draft: must change";
  const f = flagOf(r);
  return f === "red" ? "Draft: red notice" : f === "amber" ? (r.compliance?.rating === "amber" ? "Draft: amber notice" : "Draft: not checked yet") : "Draft";
}

const ORDER: Record<Flag, number> = { red: 0, amber: 1, green: 2 };

/** Drafts only, flagged ones first, then newest first. */
export function waitingFirst<T extends DraftState & { created_at: string }>(rows: T[]): T[] {
  return rows.filter((r) => r.status === "draft").sort((a, b) => ORDER[flagOf(a)] - ORDER[flagOf(b)] || b.created_at.localeCompare(a.created_at));
}

/** A campaign waits if it is ready for review, or if any of its designs is still a draft. One still being made doesn't wait yet. */
export const campaignWaits = (kit: { status: string }, items: Array<{ status: string }>) => kit.status === "ready_for_review" || (kit.status !== "generating" && items.some((i) => i.status === "draft"));

export interface Waiting {
  designs: number;
  campaigns: number;
  pages: number;
  /** Patient cases waiting for consent, and photos waiting to be checked. */
  casesAndPhotos: number;
}

const n = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

export function homeLine(w: Waiting, o: { role: PracticeRole | "super_admin"; hasWork: boolean; folderConnected: boolean }): string {
  const parts = [w.designs && n(w.designs, "design"), w.campaigns && n(w.campaigns, "campaign"), w.pages && n(w.pages, "treatment page")].filter((x): x is string => Boolean(x));
  if (parts.length) {
    const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
    const single = w.designs + w.campaigns + w.pages === 1;
    // Marketing staff can't approve everything, so they aren't told it is all theirs to do.
    return o.role === "marketing" ? `${list} ${single ? "is" : "are"} waiting for approval.` : `${list} ${single ? "needs" : "need"} you.`;
  }
  if (w.casesAndPhotos) return o.role === "marketing" ? "No designs to approve. Patient cases are waiting for a clinician." : "No designs to approve. Patient cases or photos are waiting for you below.";
  if (!o.hasWork) return "Nothing made yet. Start with your first post.";
  return `You're all caught up.${o.folderConnected ? " New patient cases appear here on their own." : ""}`;
}
