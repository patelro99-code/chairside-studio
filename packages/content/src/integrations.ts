import { createHmac, timingSafeEqual } from "node:crypto";
import type { ContentFormat } from "./formats";

// ---------------------------------------------------------------------------
// Social platforms
// ---------------------------------------------------------------------------

export type Platform = "instagram" | "facebook" | "linkedin" | "tiktok" | "gbp" | "x";

export const PLATFORMS: Record<Platform, { label: string; captionLimit: number; video: boolean; image: boolean }> = {
  instagram: { label: "Instagram", captionLimit: 2200, video: true, image: true },
  facebook: { label: "Facebook", captionLimit: 2200, video: true, image: true },
  linkedin: { label: "LinkedIn", captionLimit: 2200, video: true, image: true },
  tiktok: { label: "TikTok", captionLimit: 2200, video: true, image: false },
  gbp: { label: "Google Business Profile", captionLimit: 1500, video: false, image: true },
  x: { label: "X", captionLimit: 280, video: true, image: true },
};

/** Which platforms can carry a given format. */
export function platformsFor(format: ContentFormat): Platform[] {
  if (format === "reel") return ["instagram", "facebook", "tiktok", "linkedin"];
  if (format === "story") return ["instagram", "facebook"];
  if (["social_post", "carousel"].includes(format)) return ["instagram", "facebook", "linkedin", "gbp", "x"];
  return [];
}

export function validatePost(p: { platforms: Platform[]; caption: string; mediaCount: number; isVideo: boolean; scheduledFor: Date; now?: Date }): string[] {
  const errors: string[] = [];
  const now = p.now ?? new Date();
  if (!p.platforms.length) errors.push("Choose at least one platform.");
  for (const pl of p.platforms) {
    const spec = PLATFORMS[pl];
    if (!spec) errors.push(`Unknown platform ${pl}.`);
    else {
      if (p.caption.length > spec.captionLimit) errors.push(`${spec.label} captions are limited to ${spec.captionLimit} characters.`);
      if (p.isVideo && !spec.video) errors.push(`${spec.label} doesn't accept video here.`);
      if (!p.isVideo && !spec.image) errors.push(`${spec.label} needs a video.`);
    }
  }
  if (p.platforms.includes("instagram") && p.mediaCount === 0) errors.push("Instagram posts need an image or video.");
  if (p.scheduledFor.getTime() < now.getTime() - 60_000) errors.push("Choose a time in the future.");
  if (p.scheduledFor.getTime() > now.getTime() + 180 * 86_400_000) errors.push("Schedule up to 6 months ahead.");
  return errors;
}

/** Ayrshare /api/post body (https://www.ayrshare.com/docs/apis/post/post). */
export function ayrsharePostBody(p: { caption: string; platforms: Platform[]; mediaUrls: string[]; scheduledFor: Date | null; isVideo: boolean; altText?: string }) {
  const body: Record<string, unknown> = {
    post: p.caption,
    platforms: p.platforms.map((x) => (x === "x" ? "twitter" : x)),
  };
  if (p.mediaUrls.length) body.mediaUrls = p.mediaUrls;
  if (p.isVideo) body.isVideo = true;
  if (p.scheduledFor && p.scheduledFor.getTime() > Date.now() + 60_000) body.scheduleDate = p.scheduledFor.toISOString();
  if (p.altText && p.platforms.includes("instagram")) body.instagramOptions = { altText: [p.altText] };
  if (p.platforms.includes("gbp")) body.gmbOptions = { callToAction: { actionType: "learn_more" } };
  return body;
}

// ---------------------------------------------------------------------------
// Stripe webhook signatures (https://docs.stripe.com/webhooks#verify-manually)
// ---------------------------------------------------------------------------

export function verifyStripeSignature(payload: string, header: string | null, secret: string, toleranceSeconds = 300, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(",").map((kv) => {
      const i = kv.indexOf("=");
      return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > toleranceSeconds) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  const candidates = header
    .split(",")
    .filter((p) => p.trim().startsWith("v1="))
    .map((p) => p.trim().slice(3));
  return candidates.some((sig) => sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected)));
}

/** Test helper / sandbox: build a valid header for a payload. */
export function signStripePayload(payload: string, secret: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;
}

export type BillingTarget = "paid_active" | "past_due" | "cancelled" | null;

/** Map a Stripe event to the billing state it implies (null = ignore). */
export function stripeEventTarget(type: string, object: { status?: string; payment_status?: string; mode?: string }): BillingTarget {
  switch (type) {
    case "checkout.session.completed":
      return object.mode === "subscription" && (object.payment_status === "paid" || object.payment_status === "no_payment_required") ? "paid_active" : null;
    case "invoice.paid":
      return "paid_active";
    case "invoice.payment_failed":
      return "past_due";
    case "customer.subscription.updated":
      if (object.status === "active" || object.status === "trialing") return "paid_active";
      if (object.status === "past_due" || object.status === "unpaid") return "past_due";
      if (object.status === "canceled" || object.status === "incomplete_expired") return "cancelled";
      return null;
    case "customer.subscription.deleted":
      return "cancelled";
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Day-30 value summary
// ---------------------------------------------------------------------------

/**
 * Typical hands-on minutes to produce each asset without the tool (brief,
 * write, design, compliance check). Assumptions, shown to the founder as such.
 */
export const MINUTES_SAVED_ASSUMPTION: Record<ContentFormat, number> = {
  social_post: 45,
  carousel: 90,
  story: 30,
  reel: 120,
  tv_video: 150,
  leaflet: 180,
  newsletter: 120,
  gbp_post: 30,
  follow_up_email: 45,
};

export interface ValueInputs {
  approvedByFormat: Partial<Record<ContentFormat, number>>;
  draftsCreated: number;
  photosProcessed: number;
  metadataStripped: number;
  postsPublished: number;
  linkClicks: number;
  qrScans: number;
  uniqueVisitors: number;
  activeUsers: number;
  daysInPilot: number;
}

export function valueSummary(v: ValueInputs) {
  const approved = Object.values(v.approvedByFormat).reduce((a, b) => a + (b ?? 0), 0);
  const minutes = (Object.entries(v.approvedByFormat) as Array<[ContentFormat, number]>).reduce((a, [f, n]) => a + MINUTES_SAVED_ASSUMPTION[f] * n, 0);
  const hours = Math.round((minutes / 60) * 10) / 10;
  return {
    approvedAssets: approved,
    hoursSavedEstimate: hours,
    /** At £100/month the tool pays for itself if a team member's time is worth more than this per hour. */
    breakEvenHourlyRate: hours > 0 ? Math.round((100 / hours) * 100) / 100 : null,
    engagement: { clicks: v.linkClicks, qrScans: v.qrScans, uniqueVisitors: v.uniqueVisitors, postsPublished: v.postsPublished },
    adoption: { drafts: v.draftsCreated, activeUsers: v.activeUsers, photos: v.photosProcessed, metadataStripped: v.metadataStripped },
    healthy: approved >= 4 && v.activeUsers >= 1,
    daysInPilot: v.daysInPilot,
  };
}
