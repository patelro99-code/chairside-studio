import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "./fake-db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
const approveCalls: string[] = [];
let approveImpl: (id: string) => Record<string, unknown> = () => ({ ok: true, message: "ok" });
vi.mock("@/lib/studio", () => ({
  approveAndSchedule: vi.fn(async (_p: string, id: string) => {
    approveCalls.push(id);
    const r = approveImpl(id);
    if (r.ok) db.tables.content_items.find((i) => i.id === id)!.status = "approved";
    return r;
  }),
}));
vi.mock("@/lib/kits", () => ({ syncKitStatus: vi.fn(async () => "approved") }));
let consentReason: string | null = null;
let consentScope = ["social", "web", "email", "print", "in_practice"];
vi.mock("@/lib/consent", () => ({
  consentCheck: vi.fn(async () => consentReason),
  consentChannels: vi.fn(async () => (consentReason ? [] : consentScope)),
}));
vi.mock("@/lib/links", () => ({ shortUrlFor: (s: string) => `https://chs.to/${s}` }));
const edited = vi.fn(async (): Promise<{ bytes: Buffer; contentType: string } | null> => ({ bytes: Buffer.from("EDITED-PNG"), contentType: "image/png" }));
vi.mock("@/lib/editors", () => ({ readEditedFrame: () => edited() }));
const rendered: string[] = [];
vi.mock("@/lib/content/output", () => ({
  frameSvgs: vi.fn(async (item: { id: string }) => {
    rendered.push(item.id);
    return ["<svg>0</svg>", "<svg>1</svg>", "<svg>2</svg>"];
  }),
  framePng: vi.fn(async (svg: string) => Buffer.from(`PNG:${svg}`)),
  leafletPdf: vi.fn(async () => Buffer.from("%PDF-1.7 flyer")),
  newsletterHtml: vi.fn(async () => "<html>email</html>"),
}));

const { approveKit, buildKitPack, setKitTheme } = await import("@/lib/kit-review");
const { updateEditRequest } = await import("@/lib/edit-requests");

const P = "11111111-1111-4111-8111-111111111111";
const K = "22222222-2222-4222-8222-222222222222";
const body = (frames = 3) => ({ title: "Bonding", caption: "Caption text", hashtags: ["#smile"], callToAction: "Book", frames: Array.from({ length: frames }, (_, i) => ({ heading: `H${i}`, body: "b" })) });
const item = (id: string, format: string, over: Record<string, unknown> = {}) => ({
  id,
  practice_id: P,
  kit_id: K,
  format,
  topic: "composite_bonding",
  status: "draft",
  body: body(),
  compliance: { passed: true, status: "needs_clinician_signoff", findings: [], disclosures: ["Alpha Dental · Dr A (GDC 123456)"] },
  compliance_passed: true,
  paper_size: format === "leaflet" ? "A5" : null,
  edited_export_paths: null,
  short_link_id: null,
  media_asset_ids: ["asset-before", "asset-after"],
  created_at: "2026-12-13T10:00:00Z",
  ...over,
});

const unzip = (bytes: Buffer) => {
  const dir = mkdtempSync(join(tmpdir(), "pack-"));
  const f = join(dir, "p.zip");
  writeFileSync(f, bytes);
  return JSON.parse(execFileSync("python3", ["-I", "-c", "import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({i.filename: z.read(i).decode('latin-1') for i in z.infolist()}))", f]).toString()) as Record<string, string>;
};

beforeEach(() => {
  consentReason = null;
  consentScope = ["social", "web", "email", "print", "in_practice"];
  approveCalls.length = 0;
  rendered.length = 0;
  approveImpl = () => ({ ok: true, message: "ok" });
  edited.mockClear();
  db = fakeDb({
    campaign_kits: [{ id: K, practice_id: P, case_id: "c1", title: "Composite bonding: one patient's case", status: "ready_for_review", is_clinical: true, payloads: { gbp_post: { summary: "Hi", languageCode: "en-GB" } }, compliance_summary: {}, created_at: "2026-12-13T10:00:00Z" }],
    content_items: [item("i-car", "carousel"), item("i-gbp", "gbp_post", { body: body(1) }), item("i-fly", "leaflet"), item("i-story", "story", { compliance: { passed: false, status: "needs_revision", findings: [{ severity: "block", message: "Remove 'pain-free'" }], disclosures: [] }, compliance_passed: false })],
    short_links: [],
    media_assets: [{ id: "asset-before", clinical_lock: true }],
  });
});

describe("approve & schedule a whole kit", () => {
  it("approves every design through the normal path and reports the ones needing revision", async () => {
    approveImpl = (id) => (id === "i-story" ? { ok: false, message: "Fix the flagged wording first." } : { ok: true, message: "ok" });
    const r = await approveKit(P, K, "clinician-1");
    expect(approveCalls).toEqual(["i-car", "i-gbp", "i-fly", "i-story"]);
    expect(r).toMatchObject({ ok: true, approved: 3, kitStatus: "approved" });
    expect(r.skipped).toEqual([{ id: "i-story", format: "story", reason: "Fix the flagged wording first." }]);
    expect(r.message).toMatch(/Approved 3 designs.*1 still needs attention\. Fix the flagged wording/);
  });

  it("stops for the one-time photo check and passes the photos up", async () => {
    approveImpl = () => ({ ok: false, message: "Confirm photos", photosToConfirm: ["asset-before"] });
    const r = await approveKit(P, K, "clinician-1");
    expect(r.ok).toBe(false);
    expect(r.photosToConfirm).toEqual(["asset-before"]);
  });

  it("refuses kits from another practice or in the wrong state", async () => {
    expect((await approveKit("99999999-9999-4999-8999-999999999999", K, "u")).message).toBe("Campaign not found.");
    db.tables.campaign_kits[0].status = "generating";
    expect((await approveKit(P, K, "u")).ok).toBe(false);
    expect(approveCalls).toEqual([]);
  });
});

describe("download pack", () => {
  it("leaves out any design the database refuses to let go, with the reason", async () => {
    db.tables.campaign_kits[0].status = "approved";
    for (const i of db.tables.content_items) i.status = "approved";
    db.rpc = async (fn, a) => ({ data: fn === "content_export_check" && a.p_item_id === "i-car" ? "notice: The signature for this design was withdrawn" : null, error: null });
    const r = await buildKitPack(P, K);
    if (!r.ok) throw new Error(r.message);
    const files = unzip(r.bytes);
    expect(files["README.txt"]).toContain("The signature for this design was withdrawn");
    expect(rendered).not.toContain("i-car");
  });

  it("refuses a clinical pack before a clinician has approved it", async () => {
    const r = await buildKitPack(P, K);
    expect(r).toEqual({ ok: false, message: expect.stringMatching(/once a clinician has approved/) });
    expect(rendered).toEqual([]);
  });

  it("zips the approved designs with disclosures, prefers finished Canva/Adobe pages, and leaves out the rest", async () => {
    db.tables.campaign_kits[0].status = "approved";
    for (const i of db.tables.content_items) if (i.id !== "i-story") i.status = "approved";
    db.tables.content_items.find((i) => i.id === "i-gbp")!.edited_export_paths = ["practice/edits/gbp-0.png"];
    const r = await buildKitPack(P, K);
    if (!r.ok) throw new Error(r.message);
    expect(r.filename).toBe("composite-bonding-one-patients-case.zip");
    const files = unzip(r.bytes);
    expect(Object.keys(files)).toEqual([
      "README.txt",
      "01-carousel/slide-1.png",
      "01-carousel/slide-2.png",
      "01-carousel/slide-3.png",
      "01-carousel/caption.txt",
      "02-google-business-profile/frame-1.png",
      "02-google-business-profile/caption.txt",
      "02-google-business-profile/business-profile-post.json",
      "03-flyer/flyer-a5.pdf",
    ]);
    expect(files["01-carousel/slide-2.png"]).toBe("PNG:<svg>1</svg>");
    expect(files["02-google-business-profile/frame-1.png"]).toBe("EDITED-PNG");
    expect(files["01-carousel/caption.txt"]).toContain("GDC 123456");
    expect(JSON.parse(files["02-google-business-profile/business-profile-post.json"])).toMatchObject({ languageCode: "en-GB" });
    expect(files["README.txt"]).toMatch(/unretouched/);
    expect(files["README.txt"]).toMatch(/Bonding: Needs revision/);
    expect(rendered).toEqual(["i-car"]);
  });

  it("never touches the locked clinical photos", async () => {
    db.tables.campaign_kits[0].status = "approved";
    for (const i of db.tables.content_items) i.status = "approved";
    await buildKitPack(P, K);
    expect(db.tables.media_assets).toEqual([{ id: "asset-before", clinical_lock: true }]);
    expect(db.log.filter((l) => l.op !== "select").map((l) => l.table)).not.toContain("media_assets");
  });
});

describe("edit request queue", () => {
  beforeEach(() => {
    db.tables.edit_requests = [{ id: "33333333-3333-4333-8333-333333333333", practice_id: P, kit_id: K, note: "Swap slide 2 wording", status: "open", response: null, resolved_by: null }];
  });

  it("moves a request along and resolves it with a reply", async () => {
    expect(await updateEditRequest({ id: "33333333-3333-4333-8333-333333333333", status: "in_progress" }, "founder")).toEqual({ ok: true, message: "Updated." });
    expect(await updateEditRequest({ id: "33333333-3333-4333-8333-333333333333", status: "done", response: "Done — slide 2 updated." }, "founder")).toEqual({ ok: true, message: "Resolved." });
    expect(db.tables.edit_requests[0]).toMatchObject({ status: "done", response: "Done — slide 2 updated.", resolved_by: "founder" });
  });

  it("needs a reason to decline and rejects bad input", async () => {
    expect((await updateEditRequest({ id: "33333333-3333-4333-8333-333333333333", status: "declined" }, "founder")).ok).toBe(false);
    expect((await updateEditRequest({ id: "nope", status: "done" }, "founder")).ok).toBe(false);
    expect((await updateEditRequest({ id: "33333333-3333-4333-8333-333333333333", status: "deleted" }, "founder")).ok).toBe(false);
    expect(db.tables.edit_requests[0].status).toBe("open");
  });
});

describe("campaign colour", () => {
  it("applies to every draft in the campaign with the actor, keeps approved designs as signed off, and never touches the Brand Kit", async () => {
    db.tables.practice_brand_profiles = [{ practice_id: P, color_primary: "#0F4C5C" }];
    db.tables.content_items.find((i) => i.id === "i-fly")!.status = "approved";
    db.tables.content_items.find((i) => i.id === "i-gbp")!.theme_override = { heading_font: "Lora" };
    const r = await setKitTheme(P, K, "#aa0055", "marketing-1");
    expect(r).toMatchObject({ ok: true, updated: 3 });
    expect(r.message).toMatch(/1 approved design keeps its signed-off look/);
    expect(db.tables.campaign_kits[0]).toMatchObject({ theme_override: { color_primary: "#AA0055" }, theme_override_by: "marketing-1" });
    const byId = Object.fromEntries(db.tables.content_items.map((i) => [i.id, i]));
    expect(byId["i-car"]).toMatchObject({ override_theme: true, theme_override: { color_primary: "#AA0055" }, theme_override_by: "marketing-1", status: "draft" });
    expect(byId["i-gbp"].theme_override).toEqual({ heading_font: "Lora", color_primary: "#AA0055" });
    expect(byId["i-fly"].status).toBe("approved");
    expect(byId["i-fly"].theme_override_by).toBeUndefined();
    expect(db.tables.practice_brand_profiles).toEqual([{ practice_id: P, color_primary: "#0F4C5C" }]);
    expect(db.log.filter((l) => l.op !== "select").map((l) => l.table)).not.toContain("practice_brand_profiles");
  });

  it("goes back to the Brand Kit, keeping any other override, and refuses junk colours", async () => {
    await setKitTheme(P, K, "#AA0055", "u1");
    db.tables.content_items.find((i) => i.id === "i-gbp")!.theme_override = { heading_font: "Lora", color_primary: "#AA0055" };
    const r = await setKitTheme(P, K, null, "u2");
    expect(r.message).toBe("Back to your Brand Kit colours.");
    const byId = Object.fromEntries(db.tables.content_items.map((i) => [i.id, i]));
    expect(byId["i-car"]).toMatchObject({ override_theme: false, theme_override: null, theme_override_by: "u2" });
    expect(byId["i-gbp"]).toMatchObject({ override_theme: true, theme_override: { heading_font: "Lora" } });
    expect(db.tables.campaign_kits[0].theme_override).toBeNull();
    expect((await setKitTheme(P, K, "red;}", "u")).ok).toBe(false);
    expect((await setKitTheme("99999999-9999-4999-8999-999999999999", K, "#000000", "u")).message).toBe("Campaign not found.");
  });
});

describe("consent gates the pack and approval", () => {
  beforeEach(() => {
    db.tables.campaign_kits[0].status = "approved";
    for (const i of db.tables.content_items) if (i.id !== "i-story") i.status = "approved";
  });

  it("refuses the pack when consent is withdrawn or expired, and never renders", async () => {
    consentReason = "Consent has been withdrawn";
    expect(await buildKitPack(P, K)).toEqual({ ok: false, message: "Consent has been withdrawn" });
    consentReason = null;
    db.tables.campaign_kits[0].consent_blocked_at = "2026-12-13T12:00:00Z";
    expect(await buildKitPack(P, K)).toMatchObject({ ok: false, message: expect.stringMatching(/withdrawn or has expired/) });
    expect(rendered).toEqual([]);
  });

  it("leaves out designs for channels the consent doesn't cover", async () => {
    consentScope = ["social"];
    const r = await buildKitPack(P, K);
    if (!r.ok) throw new Error(r.message);
    const zip = unzip(r.bytes);
    expect(Object.keys(zip).some((f) => f.includes("flyer"))).toBe(false);
    expect(Object.keys(zip).some((f) => f.includes("google-business-profile"))).toBe(false);
    expect(zip["README.txt"]).toMatch(/Not covered by the patient's consent \(printed flyers\)/);
    expect(zip["README.txt"]).toMatch(/incomplete: true/);
  });

  it("won't approve a blocked campaign", async () => {
    db.tables.campaign_kits[0].status = "ready_for_review";
    db.tables.campaign_kits[0].consent_blocked_at = "2026-12-13T12:00:00Z";
    expect(await approveKit(P, K, "c1")).toMatchObject({ ok: false, message: expect.stringMatching(/blocked/) });
    expect(approveCalls).toEqual([]);
  });
});

describe("takedown alerts", () => {
  it("flags pending cancels at once when the post is due soon, after 2 failures, or once stalled", async () => {
    const { listTakedowns } = await import("@/lib/edit-requests");
    const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
    db.tables.campaign_kits = [];
    db.tables.scheduled_posts = [
      { id: "soon", status: "cancel_pending", platforms: ["instagram"], cancel_attempts: 0, cancel_requested_at: at(-1), scheduled_for: at(5) },
      { id: "failing", status: "cancel_pending", platforms: ["instagram"], cancel_attempts: 2, cancel_requested_at: at(-1), scheduled_for: at(600) },
      { id: "stalled", status: "cancel_pending", platforms: ["instagram"], cancel_attempts: 0, cancel_requested_at: at(-20), scheduled_for: at(600) },
      { id: "fine", status: "cancel_pending", platforms: ["instagram"], cancel_attempts: 0, cancel_requested_at: at(-1), scheduled_for: at(600) },
    ];
    const rows = await listTakedowns();
    expect(rows.map((r) => r.postId).sort()).toEqual(["failing", "soon", "stalled"]);
    expect(rows.every((r) => r.cancelStalled)).toBe(true);
  });
});
