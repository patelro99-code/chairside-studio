import type { ContentFormat } from "./formats";

/**
 * Pure decision logic for the zero-touch Watch Folder pipeline, kept here so
 * it's unit-tested independently of storage and providers.
 */

export type AutopilotMode = "one_tap" | "full";

/** The set of designs generated from every photo dropped into the Watch Folder. */
export const AUTOPILOT_BUNDLE: ContentFormat[] = ["social_post", "story", "tv_video", "leaflet"];

export interface AutopilotInputs {
  mode: AutopilotMode;
  /** Synthetic sandbox samples contain no person. */
  syntheticSample: boolean;
  /** Result of the automated face check on the processed photo (null = no automated check available). */
  facesDetected: number | null;
  compliancePassed: boolean;
  /** Every design is rated green and needs no named approver (no patient case, clinical claim or offer). */
  greenAndNonClinical: boolean;
  socialConnected: boolean;
}

export interface AutopilotDecision {
  autoConfirmAnonymised: boolean;
  autoApprove: boolean;
  autoSchedule: boolean;
  reason: string;
}

/**
 * Full Autopilot only acts without a human when an automated face check has
 * cleared the photo (or it is a synthetic sample) and every design is green and
 * non-clinical. Everything else waits for a named person. The database enforces the same rule.
 */
export function decideAutopilot(i: AutopilotInputs): AutopilotDecision {
  const imageCleared = i.syntheticSample || i.facesDetected === 0;
  if (i.mode === "one_tap") {
    return { autoConfirmAnonymised: false, autoApprove: false, autoSchedule: false, reason: "Waiting for your one-tap approval." };
  }
  if (!imageCleared) {
    return {
      autoConfirmAnonymised: false,
      autoApprove: false,
      autoSchedule: false,
      reason: i.facesDetected === null ? "Held for review: automatic face checking isn't switched on yet." : `Held for review: ${i.facesDetected} face(s) detected.`,
    };
  }
  if (!i.compliancePassed) {
    return { autoConfirmAnonymised: true, autoApprove: false, autoSchedule: false, reason: "Held for review: a compliance check needs your attention." };
  }
  if (!i.greenAndNonClinical) {
    return { autoConfirmAnonymised: true, autoApprove: false, autoSchedule: false, reason: "Held for review: clinical content, offers and flagged wording need the owner or a clinician." };
  }
  return { autoConfirmAnonymised: true, autoApprove: true, autoSchedule: true, reason: i.socialConnected ? "Approved and scheduled automatically." : "Approved and queued automatically (simulated until social accounts are connected)." };
}

/**
 * Next posting slots: weekdays at 12:30 and 18:30 UK time, skipping any slot
 * within 3 hours of an already scheduled post. Returns UTC Dates.
 */
export function nextPostingSlots(now: Date, taken: Date[], count: number): Date[] {
  const out: Date[] = [];
  const blocked = [...taken];
  const slotHours = [12.5, 18.5];
  for (let day = 0; day < 60 && out.length < count; day++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + day));
    const dow = d.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    for (const h of slotHours) {
      const slot = new Date(d.getTime() + h * 3600_000 - ukOffsetMinutes(d) * 60_000);
      if (slot.getTime() < now.getTime() + 30 * 60_000) continue;
      if (blocked.some((t) => Math.abs(t.getTime() - slot.getTime()) < 3 * 3600_000)) continue;
      out.push(slot);
      blocked.push(slot);
      if (out.length === count) break;
    }
  }
  return out;
}

/** Minutes the UK is ahead of UTC on a given date (BST = 60, GMT = 0). */
export function ukOffsetMinutes(d: Date): number {
  const y = d.getUTCFullYear();
  const lastSunday = (month: number) => {
    const last = new Date(Date.UTC(y, month + 1, 0));
    return new Date(Date.UTC(y, month, last.getUTCDate() - last.getUTCDay(), 1));
  };
  return d >= lastSunday(2) && d < lastSunday(9) ? 60 : 0;
}

/** Only image files directly inside the watch folder are eligible (no sub-folders, no other file types). */
export function isWatchableImage(name: string, sizeBytes: number | null): boolean {
  return /\.(jpe?g|png|heic|heif|webp|tiff?)$/i.test(name) && !name.startsWith(".") && (sizeBytes === null || (sizeBytes > 10_000 && sizeBytes <= 30 * 1024 * 1024));
}
