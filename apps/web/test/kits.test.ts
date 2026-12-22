import { beforeEach, describe, expect, it, vi } from "vitest";
import { planKit } from "@chairside/content";
import { fakeDb, type FakeDb } from "./fake-db";

let db: FakeDb;
const generated: Array<Record<string, unknown>> = [];
let failOn: string | null = null;

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
vi.mock("@/lib/links", () => ({ createShortLink: vi.fn(async () => ({ id: "link-1", slug: "abc2345" })), shortUrlFor: (s: string) => `https://app.example/l/${s}` }));
vi.mock("../src/lib/content/generate", () => ({
  generateContent: vi.fn(async (input: Record<string, unknown> & { shape: (b: unknown) => { caption: string; frames: unknown[] } }) => {
    if (failOn === input.format) throw new Error("model down");
    generated.push(input);
    const id = `item-${input.format as string}`;
    const body = input.shape({ title: "T", hook: "H", caption: "Caption text", hashtags: [], altText: "", frames: [{ heading: "A", body: "a" }, { heading: "B", body: "b" }, { heading: "Next step", body: "Book" }], sections: [{ heading: "Next step", body: "Book" }], callToAction: "Book" });
    db.tables.content_items.push({ id, format: input.format, status: "draft", kit_id: input.kitId, body, compliance: { passed: true, status: "needs_clinician_signoff", disclosures: ["Alpha · NHS & private · Dr A GDC 123456"], findings: [] } });
    return id;
  }),
}));

const { generateKitForCase, syncKitStatus, mediaFor, kitError, generatePendingKits } = await import("../src/lib/kits");

const P = "11111111-1111-4111-8111-111111111111";
let rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>;
let rpcError: string | null;

beforeEach(() => {
  generated.length = 0;
  failOn = null;
  rpcError = null;
  rpcCalls = [];
  db = fakeDb({
    clinical_cases: [{ id: "case-1", practice_id: P, case_type: "bonding", status: "ready", consent_status: "recorded", before_asset_ids: ["b1"], after_asset_ids: ["a1"], other_asset_ids: ["o1"], title: "Composite bonding", updated_at: "1" }],
    campaign_kits: [],
    content_items: [],
    practice_clinicians: [{ id: "cl-1", practice_id: P, active: true }],
    practice_brand_profiles: [{ practice_id: P, website_url: "https://alpha.example" }],
    media_videos: [],
    scheduled_posts: [],
  });
  db.rpc = async (fn, args) => {
    rpcCalls.push({ fn, args });
    if (fn === "start_campaign_kit") {
      if (rpcError) return { data: null, error: { message: rpcError } };
      db.tables.campaign_kits.push({ id: "kit-1", practice_id: P, case_id: args.p_case_id, status: "generating", is_clinical: true });
      return { data: "kit-1", error: null };
    }
    if (fn === "case_quota") return { data: { remaining: 2, paused: false }, error: null };
    if (fn === "practice_access") return { data: "full", error: null };
    return { data: null, error: null };
  };
});

describe("kit generation", () => {
  it("creates the full suite for a consented case, before/after only where allowed", async () => {
    const r = await generateKitForCase("case-1");
    expect(r).toMatchObject({ ok: true, kitId: "kit-1" });
    expect(rpcCalls[0]).toMatchObject({ fn: "start_campaign_kit", args: { p_case_id: "case-1", p_origin: "case", p_title: "Composite bonding: patient case" } });
    expect(generated.map((g) => g.format)).toEqual(["carousel", "reel", "story", "gbp_post", "newsletter", "follow_up_email", "tv_video", "leaflet"]);
    expect(generated.every((g) => g.kitId === "kit-1" && g.caseId === "case-1")).toBe(true);
    expect(generated.filter((g) => g.beforeAfter).map((g) => g.format)).toEqual(["carousel", "reel", "story", "gbp_post", "tv_video"]);
    expect(generated.find((g) => g.format === "newsletter")?.mediaAssetIds).toEqual([]);
    expect(generated.find((g) => g.format === "leaflet")).toMatchObject({ paperSize: "A5", mediaAssetIds: ["a1"] });
    const kit = db.tables.campaign_kits[0];
    expect(kit).toMatchObject({ status: "ready_for_review", compliance_summary: { total: 8, passed: 8, needs_revision: 0, needs_clinician_signoff: 8 } });
    const payloads = kit.payloads as { gbp_post: { summary: string; callToAction: unknown }; reel_plan: { mode: string } };
    expect(payloads.gbp_post.summary).toMatch(/GDC 123456$/);
    expect(payloads.gbp_post.callToAction).toEqual({ actionType: "LEARN_MORE", url: "https://app.example/l/abc2345" });
    expect(payloads.reel_plan.mode).toBe("photos");
    expect(db.tables.clinical_cases[0].status).toBe("generated");
    // The carousel opens with the compliant cover.
    const carousel = db.tables.content_items.find((i) => i.format === "carousel")!.body as { frames: Array<{ heading: string }> };
    expect(carousel.frames[0].heading).toBe("Composite bonding: one patient's case");
  });

  it("never starts without consent (app gate before the database)", async () => {
    Object.assign(db.tables.clinical_cases[0], { status: "needs_consent", consent_status: "missing" });
    expect(await generateKitForCase("case-1")).toMatchObject({ ok: false, code: "consent" });
    expect(rpcCalls).toHaveLength(0);
  });

  it("reports the weekly cap and pause clearly", async () => {
    rpcError = "cap_reached: Weekly limit of 5 kits reached; resets Mon 14 Dec";
    expect(await generateKitForCase("case-1")).toEqual({ ok: false, code: "cap_reached", message: "Weekly limit of 5 kits reached; resets Mon 14 Dec" });
    rpcError = "paused: Generation is paused for this practice";
    expect((await generateKitForCase("case-1")).code).toBe("paused");
    expect(generated).toHaveLength(0);
  });

  it("marks the kit failed and puts the case back to ready if generation breaks", async () => {
    failOn = "story";
    const r = await generateKitForCase("case-1");
    expect(r).toMatchObject({ ok: false, code: "error" });
    expect(db.tables.campaign_kits[0]).toMatchObject({ status: "failed", error: "model down" });
  });

  it("parses database error codes", () => {
    expect(kitError("consent: Waiting for patient consent")).toEqual({ code: "consent", message: "Waiting for patient consent" });
    expect(kitError("something else")).toEqual({ code: "error", message: "Couldn't start the campaign." });
  });

  it("picks media per deliverable", () => {
    const plan = planKit({ caseType: "bonding", paired: true });
    const c = { before_asset_ids: ["b"], after_asset_ids: ["a"], other_asset_ids: ["o"] };
    expect(mediaFor(plan.find((d) => d.format === "carousel")!, c)).toEqual(["b", "a"]);
    expect(mediaFor(plan.find((d) => d.format === "follow_up_email")!, c)).toEqual([]);
    expect(mediaFor(plan.find((d) => d.format === "leaflet")!, c)).toEqual(["a"]);
    expect(mediaFor(plan.find((d) => d.format === "leaflet")!, { before_asset_ids: [], after_asset_ids: [], other_asset_ids: [] })).toEqual([]);
  });

  it("retries ready cases while allowance remains", async () => {
    expect(await generatePendingKits()).toBe(1);
    db.tables.clinical_cases.push({ id: "case-2", practice_id: P, case_type: "hygiene", status: "ready", consent_status: "recorded", before_asset_ids: [], after_asset_ids: [], other_asset_ids: ["x"], updated_at: "2" });
    db.rpc = async (fn) => ({ data: fn === "practice_access" ? "full" : { remaining: 0, paused: false }, error: null });
    expect(await generatePendingKits()).toBe(0);
    // Free period over: no background campaigns.
    db.rpc = async (fn) => ({ data: fn === "practice_access" ? "paywall" : { remaining: 5, paused: false }, error: null });
    expect(await generatePendingKits()).toBe(0);
  });
});

describe("kit status follows its designs", () => {
  beforeEach(() => {
    db.tables.campaign_kits.push({ id: "k", practice_id: P, status: "ready_for_review", is_clinical: true });
    db.tables.content_items.push({ id: "c1", kit_id: "k", format: "carousel", status: "approved" }, { id: "l1", kit_id: "k", format: "leaflet", status: "draft" });
  });

  it("stays in review until every design is approved, then records the clinician", async () => {
    expect(await syncKitStatus("k", "clin-1")).toBe("ready_for_review");
    db.tables.content_items[1].status = "approved";
    expect(await syncKitStatus("k", "clin-1")).toBe("approved");
    expect(db.tables.campaign_kits[0]).toMatchObject({ approved_via: "clinician", approved_by: "clin-1" });
  });

  it("never lets a clinical kit be approved without a person", async () => {
    db.tables.content_items[1].status = "approved";
    expect(await syncKitStatus("k", null)).toBe("ready_for_review");
  });

  it("moves to scheduled when every social design is queued", async () => {
    db.tables.content_items[1].status = "approved";
    db.tables.scheduled_posts.push({ content_item_id: "c1", status: "queued" });
    expect(await syncKitStatus("k", "clin-1")).toBe("scheduled");
  });

  it("lets non-clinical kits be approved by autopilot", async () => {
    Object.assign(db.tables.campaign_kits[0], { is_clinical: false });
    db.tables.content_items[1].status = "approved";
    await syncKitStatus("k", null);
    expect(db.tables.campaign_kits[0]).toMatchObject({ approved_via: "autopilot" });
  });
});
