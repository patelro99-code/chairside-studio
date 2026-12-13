import { FULL_KIT, KIT_FORMAT_LABEL, type KitFormat } from "./kit";
import type { ComplianceStatus } from "./compliance";
import type { ContentFormat } from "./formats";

/**
 * Practice Studio "Ready for review" model (pure; unit-tested): one card per campaign kit, format
 * tabs in a fixed order, a compliance badge per design and exactly one primary action.
 */

export type KitStatus = "generating" | "ready_for_review" | "approved" | "scheduled" | "failed" | "archived";

export interface ReviewItem {
  id: string;
  format: ContentFormat;
  status: string;
  compliancePassed: boolean;
  complianceStatus?: ComplianceStatus | null;
  /** Explicit findings to show (rule messages + fixes). */
  blockers: number;
  scheduledFor: string | null;
}

export interface ReviewKit {
  id: string;
  title: string;
  status: KitStatus;
  isClinical: boolean;
  createdAt: string;
  items: ReviewItem[];
  openEditRequests: number;
}

export type Badge = "passed" | "needs_revision" | "needs_signoff";
export type PrimaryAction = "approve" | "fix" | "download" | "wait" | "none";

export interface KitTab {
  format: ContentFormat;
  label: string;
  itemIds: string[];
  badge: Badge;
}

export interface KitCardModel {
  tabs: KitTab[];
  counts: Record<Badge, number>;
  statusLabel: string;
  primary: { action: PrimaryAction; label: string };
  approvedCount: number;
  total: number;
  /** Clinical kit and the viewer isn't a clinician/owner. */
  needsClinician: boolean;
}

export function badgeFor(i: Pick<ReviewItem, "compliancePassed" | "complianceStatus">, clinical: boolean): Badge {
  if (!i.compliancePassed || i.complianceStatus === "needs_revision") return "needs_revision";
  if (i.complianceStatus === "needs_clinician_signoff" || (clinical && !i.complianceStatus)) return "needs_signoff";
  return "passed";
}

export const BADGE_LABEL: Record<Badge, string> = { passed: "Passed", needs_revision: "Needs revision", needs_signoff: "Needs clinician sign-off" };

const ORDER: ContentFormat[] = [...FULL_KIT, "social_post"];
const LABEL = (f: ContentFormat) => (KIT_FORMAT_LABEL as Record<string, string>)[f] ?? (f === "social_post" ? "Post" : f);

const worst = (badges: Badge[]): Badge => (badges.includes("needs_revision") ? "needs_revision" : badges.includes("needs_signoff") ? "needs_signoff" : "passed");

export function kitCardModel(k: ReviewKit, viewer: { canApproveClinical: boolean }): KitCardModel {
  const live = k.items.filter((i) => i.status !== "dismissed" && i.status !== "archived");
  const tabs: KitTab[] = [];
  for (const f of ORDER) {
    const its = live.filter((i) => i.format === f);
    if (its.length) tabs.push({ format: f, label: LABEL(f), itemIds: its.map((i) => i.id), badge: worst(its.map((i) => badgeFor(i, k.isClinical))) });
  }
  for (const i of live.filter((x) => !ORDER.includes(x.format))) tabs.push({ format: i.format, label: LABEL(i.format), itemIds: [i.id], badge: badgeFor(i, k.isClinical) });

  const counts: Record<Badge, number> = { passed: 0, needs_revision: 0, needs_signoff: 0 };
  for (const i of live) counts[badgeFor(i, k.isClinical)]++;
  const approvedCount = live.filter((i) => i.status === "approved").length;
  const needsClinician = k.isClinical && !viewer.canApproveClinical;

  let primary: KitCardModel["primary"];
  if (k.status === "generating") primary = { action: "wait", label: "Generating…" };
  else if (k.status === "failed" || k.status === "archived") primary = { action: "none", label: k.status === "failed" ? "Couldn't generate" : "Archived" };
  else if (k.status === "approved" || k.status === "scheduled") primary = { action: "download", label: "Download pack" };
  else if (counts.needs_revision > 0 && counts.needs_revision === live.length) primary = { action: "fix", label: "Fix to approve" };
  // Everything that can be approved is: the pack (approved designs only) is the next step.
  else if (approvedCount > 0 && approvedCount === live.length - live.filter((i) => badgeFor(i, k.isClinical) === "needs_revision" && i.status !== "approved").length) primary = { action: "download", label: "Download pack" };
  else if (needsClinician) primary = { action: "wait", label: "Waiting for a clinician" };
  else primary = { action: "approve", label: counts.needs_revision ? `Approve ${live.length - counts.needs_revision} & schedule` : "Approve & schedule" };

  const statusLabel =
    k.status === "ready_for_review"
      ? counts.needs_revision
        ? `Ready for review · ${counts.needs_revision} need${counts.needs_revision === 1 ? "s" : ""} revision`
        : "Ready for review"
      : ({ generating: "Generating", approved: "Approved", scheduled: "Scheduled", failed: "Failed", archived: "Archived" } as Record<string, string>)[k.status];
  return { tabs, counts, statusLabel, primary, approvedCount, total: live.length, needsClinician };
}

/** Feed order: things needing action first (newest first within), then approved/scheduled. */
export function sortFeed<T extends Pick<ReviewKit, "status" | "createdAt">>(kits: T[]): T[] {
  const rank: Record<string, number> = { ready_for_review: 0, generating: 1, failed: 2, approved: 3, scheduled: 4, archived: 5 };
  return [...kits].sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export const isKitTabFormat = (f: string): f is KitFormat => (FULL_KIT as readonly string[]).includes(f);
