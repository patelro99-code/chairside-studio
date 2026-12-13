import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "./fake-db";

let db: FakeDb;
let userRpc: { data: unknown; error: { message: string } | null } = { data: null, error: null };
const userCalls: Array<[string, unknown]> = [];
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: async (fn: string, args: unknown) => (userCalls.push([fn, args]), userRpc) }),
}));
const cancelled: string[] = [];
let providerUp = true;
vi.mock("@/lib/social", () => ({
  ayrshareConfigured: () => true,
  cancelAtProvider: vi.fn(async (_p: string, id: string) => {
    if (!providerUp) throw new Error("Ayrshare 503");
    cancelled.push(id);
  }),
}));

const { consentCheck, recordConsent, sweepExpiredConsent, withdrawConsent } = await import("@/lib/consent");
const CASE = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  db = fakeDb({ scheduled_posts: [{ id: "p2", error: null }] });
  userCalls.length = 0;
  cancelled.length = 0;
  providerUp = true;
  userRpc = { data: null, error: null };
});

describe("consent (app side)", () => {
  it("asks the database, per channel, and returns a readable reason", async () => {
    db.rpc = vi.fn(async (_fn: string, args: { p_channel: string | null }) => ({ data: args.p_channel === "print" ? "consent: The patient's consent doesn't cover print" : null, error: null })) as never;
    expect(await consentCheck(CASE, "leaflet")).toBe("The patient's consent doesn't cover print");
    expect(await consentCheck(CASE, "carousel")).toBeNull();
    expect(await consentCheck(null, "leaflet")).toBeNull();
    expect((db.rpc as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]).toEqual(["consent_check", { p_case_id: CASE, p_channel: "print" }]);
  });

  it("fails closed if the check itself errors", async () => {
    db.rpc = vi.fn(async () => ({ data: null, error: { message: "boom" } })) as never;
    expect(await consentCheck(CASE, "carousel")).toMatch(/Couldn't confirm/);
  });

  it("records consent through the user's session with a validated, sorted scope", async () => {
    const r = await recordConsent(CASE, { channels: ["social", "email", "social"], fullFace: false, photosCheckedNoFullFace: true, signedOn: "2026-12-01", expiresOn: null, documentSha256: null });
    expect(r.ok).toBe(true);
    expect(userCalls[0]).toEqual(["record_case_consent", expect.objectContaining({ p_case_id: CASE, p_channels: ["email", "social"], p_photos_checked_no_full_face: true })]);
    expect((await recordConsent(CASE, { channels: [], fullFace: false, photosCheckedNoFullFace: true, signedOn: "2026-12-01", expiresOn: null, documentSha256: null })).ok).toBe(false);
    expect(userCalls).toHaveLength(1);
  });

  it("withdrawal cancels at the provider too, and keeps provider failures visible", async () => {
    userRpc = {
      data: {
        cancelled: 2,
        cancelled_posts: [
          { id: "p1", practice_id: "pr", provider: "ayrshare", provider_post_id: "ayr-1" },
          { id: "p0", practice_id: "pr", provider: "sandbox", provider_post_id: null },
        ],
        published: [{ id: "p9", platforms: ["instagram"], post_urls: { instagram: "https://instagram.com/p/x" } }],
      },
      error: null,
    };
    const r = await withdrawConsent(CASE, "  patient asked  ");
    expect(userCalls[0]).toEqual(["revoke_case_consent", { p_case_id: CASE, p_reason: "patient asked" }]);
    expect(cancelled).toEqual(["ayr-1"]);
    expect(r).toMatchObject({ ok: true, cancelled: 2, providerFailures: 0 });
    expect(r.message).toMatch(/2 scheduled posts cancelled.*1 post is already live/);

    providerUp = false;
    userRpc = { data: { cancelled: 1, cancelled_posts: [{ id: "p2", practice_id: "pr", provider: "ayrshare", provider_post_id: "ayr-2" }], published: [] }, error: null };
    const r2 = await withdrawConsent(CASE, null);
    expect(r2.providerFailures).toBe(1);
    expect(db.tables.scheduled_posts[0].error).toMatch(/provider cancel failed: Ayrshare 503/);
  });

  it("the expiry sweep reuses the same cancellation, and surfaces DB failures", async () => {
    db.rpc = vi.fn(async () => ({ data: { cases: 1, cancelled_posts: [{ id: "p3", practice_id: "pr", provider: "ayrshare", provider_post_id: "ayr-3" }] }, error: null })) as never;
    expect(await sweepExpiredConsent()).toEqual({ cases: 1, providerFailures: 0 });
    expect(cancelled).toEqual(["ayr-3"]);
    db.rpc = vi.fn(async () => ({ data: null, error: { message: "permission denied" } })) as never;
    await expect(sweepExpiredConsent()).rejects.toThrow(/Consent sweep failed/);
  });
});
