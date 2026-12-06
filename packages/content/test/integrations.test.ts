import { describe, expect, it } from "vitest";
import { ayrsharePostBody, platformsFor, signStripePayload, stripeEventTarget, validatePost, valueSummary, verifyStripeSignature } from "../src/index";

describe("social posting", () => {
  it("maps formats to platforms that accept them", () => {
    expect(platformsFor("reel")).toContain("tiktok");
    expect(platformsFor("leaflet")).toEqual([]);
    expect(platformsFor("carousel")).not.toContain("tiktok");
  });

  it("validates captions, media and timing per platform", () => {
    const now = new Date("2026-12-06T10:00:00Z");
    const later = new Date("2026-12-07T10:00:00Z");
    expect(validatePost({ platforms: ["instagram"], caption: "hi", mediaCount: 1, isVideo: false, scheduledFor: later, now })).toEqual([]);
    expect(validatePost({ platforms: ["x"], caption: "a".repeat(281), mediaCount: 1, isVideo: false, scheduledFor: later, now })[0]).toMatch(/280/);
    expect(validatePost({ platforms: ["instagram"], caption: "hi", mediaCount: 0, isVideo: false, scheduledFor: later, now })).toContain("Instagram posts need an image or video.");
    expect(validatePost({ platforms: ["gbp"], caption: "hi", mediaCount: 1, isVideo: true, scheduledFor: later, now })[0]).toMatch(/video/);
    expect(validatePost({ platforms: ["facebook"], caption: "hi", mediaCount: 1, isVideo: false, scheduledFor: new Date("2026-12-01"), now })).toContain("Choose a time in the future.");
  });

  it("builds Ayrshare payloads", () => {
    const b = ayrsharePostBody({ caption: "Hello", platforms: ["instagram", "x"], mediaUrls: ["https://cdn/x.png"], scheduledFor: new Date(Date.now() + 3_600_000), isVideo: false, altText: "Alt" });
    expect(b.platforms).toEqual(["instagram", "twitter"]);
    expect(b.scheduleDate).toBeTypeOf("string");
    expect(b.instagramOptions).toEqual({ altText: ["Alt"] });
    expect(ayrsharePostBody({ caption: "x", platforms: ["facebook"], mediaUrls: [], scheduledFor: new Date(), isVideo: false }).scheduleDate).toBeUndefined();
  });
});

describe("stripe", () => {
  const secret = "whsec_test";
  const payload = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });

  it("accepts valid signatures and rejects tampered, stale or missing ones", () => {
    const now = 1_800_000_000;
    const header = signStripePayload(payload, secret, now);
    expect(verifyStripeSignature(payload, header, secret, 300, now)).toBe(true);
    expect(verifyStripeSignature(payload + " ", header, secret, 300, now)).toBe(false);
    expect(verifyStripeSignature(payload, header, "whsec_other", 300, now)).toBe(false);
    expect(verifyStripeSignature(payload, header, secret, 300, now + 301)).toBe(false);
    expect(verifyStripeSignature(payload, null, secret)).toBe(false);
    expect(verifyStripeSignature(payload, `t=${now},v0=abc`, secret, 300, now)).toBe(false);
  });

  it("maps events to billing states", () => {
    expect(stripeEventTarget("checkout.session.completed", { mode: "subscription", payment_status: "paid" })).toBe("paid_active");
    expect(stripeEventTarget("checkout.session.completed", { mode: "payment", payment_status: "paid" })).toBeNull();
    expect(stripeEventTarget("invoice.payment_failed", {})).toBe("past_due");
    expect(stripeEventTarget("customer.subscription.updated", { status: "canceled" })).toBe("cancelled");
    expect(stripeEventTarget("customer.subscription.deleted", {})).toBe("cancelled");
    expect(stripeEventTarget("charge.refunded", {})).toBeNull();
  });
});

describe("value summary", () => {
  it("estimates hours saved from approved assets only, with explicit assumptions", () => {
    const v = valueSummary({
      approvedByFormat: { carousel: 4, leaflet: 1, reel: 2 },
      draftsCreated: 12,
      photosProcessed: 20,
      metadataStripped: 18,
      postsPublished: 5,
      linkClicks: 40,
      qrScans: 15,
      uniqueVisitors: 30,
      activeUsers: 3,
      daysInPilot: 30,
    });
    expect(v.approvedAssets).toBe(7);
    expect(v.hoursSavedEstimate).toBe(13); // (4*90 + 180 + 2*120) / 60
    expect(v.breakEvenHourlyRate).toBe(7.69);
    expect(v.healthy).toBe(true);
    expect(valueSummary({ approvedByFormat: {}, draftsCreated: 0, photosProcessed: 0, metadataStripped: 0, postsPublished: 0, linkClicks: 0, qrScans: 0, uniqueVisitors: 0, activeUsers: 0, daysInPilot: 5 }).breakEvenHourlyRate).toBeNull();
  });
});
