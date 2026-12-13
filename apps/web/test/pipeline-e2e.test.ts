/**
 * End-to-end over the whole Sprint 8 flow, with the real pure logic and renderers and an in-memory DB:
 * dropped photos → classification & pairing → consent gate → 8-format campaign kit → UK compliance →
 * Ready-for-Review card → clinician approval → ZIP pack + README → UK-time calendar → edit request.
 * Only the network edges (model drafting, storage, social APIs) are stand-ins.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assignStages,
  buildCalendar,
  canGenerate,
  checkCompliance,
  combineClassification,
  draftText,
  framesFor,
  kitCardModel,
  nameSignal,
  nextCaseStatus,
  planKit,
  renderFrameSvg,
  renderLeafletPdf,
  renderNewsletterHtml,
  resolveTheme,
  RISKS_AND_ALTERNATIVES,
  shapeForKit,
  stageOf,
  type CaseState,
  type ContentBody,
  type KitFormat,
} from "@chairside/content";
import { describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "./fake-db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
let consentReason: string | null = null;
let consentScope = ["social", "web", "email", "print", "in_practice"];
vi.mock("@/lib/consent", () => ({
  consentCheck: vi.fn(async () => consentReason),
  consentChannels: vi.fn(async () => (consentReason ? [] : consentScope)),
}));
vi.mock("@/lib/links", () => ({ shortUrlFor: (s: string) => `https://chs.to/${s}` }));
vi.mock("@/lib/editors", () => ({ readEditedFrame: async () => null }));
vi.mock("@/lib/kits", () => ({
  syncKitStatus: vi.fn(async (kitId: string) => {
    const items = db.tables.content_items.filter((i) => i.kit_id === kitId);
    const kit = db.tables.campaign_kits.find((k) => k.id === kitId)!;
    if (items.every((i) => i.status === "approved")) kit.status = "approved";
    return kit.status;
  }),
}));
// Approval = the real rule: only designs that pass compliance can be approved; social ones get scheduled.
vi.mock("@/lib/studio", () => ({
  approveAndSchedule: vi.fn(async (_p: string, id: string, userId: string) => {
    const item = db.tables.content_items.find((i) => i.id === id)!;
    if (!item.compliance_passed) return { ok: false, message: "Fix the flagged wording first." };
    Object.assign(item, { status: "approved", approved_by: userId });
    if (["carousel", "story", "social_post"].includes(item.format as string)) {
      db.tables.scheduled_posts.push({ id: `post-${id}`, content_item_id: id, scheduled_for: item.format === "carousel" ? "2027-03-28T23:30:00Z" : "2026-12-15T18:00:00Z", status: "queued" });
    }
    return { ok: true, message: "Approved." };
  }),
}));
const THEME = resolveTheme({ color_primary: "#0F4C5C", color_secondary: "#7FB3C2", color_accent: "#E9C46A", color_surface: "#FAFAF7", color_text: "#1D2A30", heading_font: "Inter", body_font: "Inter", style_preset: "clinical_minimalist" }, null, false);
vi.mock("@/lib/content/output", () => ({
  frameSvgs: async (item: { format: KitFormat; body: ContentBody; compliance: { disclosures: string[] } }) =>
    framesFor(item.format, item.body).map((f) => renderFrameSvg(f, { format: item.format, theme: THEME, practiceName: "Alpha Dental", disclosure: item.compliance.disclosures.join(" · ") })),
  framePng: async (svg: string) => Buffer.from(svg),
  leafletPdf: async (item: { body: ContentBody; compliance: { disclosures: string[] } }) => Buffer.from(await renderLeafletPdf(item.body, { theme: THEME, practiceName: "Alpha Dental", disclosure: item.compliance.disclosures.join(" · "), paper: "A5" })),
  newsletterHtml: async (item: { body: ContentBody; compliance: { disclosures: string[] } }) => renderNewsletterHtml(item.body, THEME, { practiceName: "Alpha Dental", disclosure: item.compliance.disclosures.join(" · ") }),
}));

const { approveKit, buildKitPack } = await import("@/lib/kit-review");
const { updateEditRequest } = await import("@/lib/edit-requests");

const P = "11111111-1111-4111-8111-111111111111";
const K = "22222222-2222-4222-8222-222222222222";
const unzip = (bytes: Buffer) => {
  const f = join(mkdtempSync(join(tmpdir(), "e2e-")), "p.zip");
  writeFileSync(f, bytes);
  return JSON.parse(execFileSync("python3", ["-I", "-c", "import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps({i.filename: z.read(i).decode('latin-1') for i in z.infolist()}))", f]).toString()) as Record<string, string>;
};

/** Stand-in for the model draft: compliant copy, with one design carrying a banned claim. */
const draft = (format: KitFormat): ContentBody => ({
  title: "Composite bonding",
  hook: "Small chips, repaired in one visit",
  caption: format === "story" ? "Pain-free bonding with guaranteed results!" : "Bonding can repair small chips. Results vary from person to person, depending on your teeth.",
  hashtags: ["#bonding"],
  altText: "Before and after composite bonding",
  callToAction: "Book an assessment",
  frames: [{ heading: "What is bonding?", body: "Tooth-coloured resin shaped onto the tooth." }],
  sections: [{ heading: "What is bonding?", body: "Tooth-coloured resin shaped onto the tooth." }],
});

describe("Sprint 8 end-to-end", () => {
  it("runs from dropped photos to an approved, downloadable, scheduled campaign", async () => {
    // 1. Drop: two photos land in "Consented Cases/Case 12".
    const files = [
      { id: "a-before", name: "case12_before_bonding.jpg", takenAt: "2026-10-01T10:00:00Z" },
      { id: "a-after", name: "case12_after_bonding.jpg", takenAt: "2026-11-20T10:00:00Z" },
    ];
    const cls = files.map((f) => combineClassification(null, nameSignal(f.name, "Consented Cases"), "clinical_cases"));
    expect(cls.map((c) => c.caseType)).toEqual(["bonding", "bonding"]);
    const pairing = assignStages(files.map((f) => ({ assetId: f.id, stage: stageOf(f.name), takenAt: f.takenAt })));
    expect(pairing).toMatchObject({ before: ["a-before"], after: ["a-after"], method: "labels" });

    // 2. Consent gate: nothing is drafted until a clinician records consent.
    const kase: CaseState = { caseType: "bonding", ...pairing, consent: "missing", status: "collecting" };
    kase.status = nextCaseStatus(kase);
    expect(kase.status).toBe("needs_consent");
    expect(canGenerate(kase).ok).toBe(false);
    kase.consent = "recorded";
    kase.status = nextCaseStatus(kase);
    expect(canGenerate(kase)).toEqual({ ok: true });

    // 3. Kit: 8 formats, each shaped (cover, risks frame) and checked against UK rules.
    const plan = planKit({ caseType: "bonding", paired: true, paperSize: "A5" });
    expect(plan.map((d) => d.format)).toEqual(["carousel", "reel", "story", "gbp_post", "newsletter", "follow_up_email", "tv_video", "leaflet"]);
    db = fakeDb({ campaign_kits: [], content_items: [], scheduled_posts: [], short_links: [], edit_requests: [], media_assets: [{ id: "a-before", clinical_lock: true }, { id: "a-after", clinical_lock: true }] });
    db.tables.campaign_kits.push({ id: K, practice_id: P, case_id: "case-12", title: "Composite bonding: one patient's case", status: "ready_for_review", is_clinical: true, payloads: { gbp_post: { languageCode: "en-GB" }, reel_plan: { mode: "photos" } }, compliance_summary: {}, created_at: "2026-12-13T10:00:00Z" });
    for (const d of plan) {
      const body = shapeForKit(draft(d.format), d, "bonding");
      const compliance = checkCompliance(draftText(body), {
        region: "uk",
        practiceName: "Alpha Dental",
        nhsStatus: "mixed",
        clinicians: [{ name: "Dr A Patel", registration: "123456" }],
        usesPatientImage: d.beforeAfter,
        isBeforeAfter: d.beforeAfter,
        identifiableImage: false,
        consentRecorded: true,
        treatmentContent: true,
        beforeAfterUnaltered: true,
        mentionsPrice: false,
      });
      db.tables.content_items.push({ id: `i-${d.format}`, practice_id: P, kit_id: K, case_id: "case-12", format: d.format, topic: "composite_bonding", status: "draft", body, compliance, compliance_passed: compliance.passed, paper_size: d.paperSize ?? null, edited_export_paths: null, short_link_id: null, media_asset_ids: d.beforeAfter ? ["a-before", "a-after"] : [], created_at: "2026-12-13T10:00:00Z" });
    }
    const items = db.tables.content_items;
    const carousel = items.find((i) => i.format === "carousel")!;
    expect((carousel.body as ContentBody).frames[0].body).toMatch(/patient's consent.*unretouched.*results vary/i);
    // Every design carries the risks & alternatives text (as an "Is it right for you?" frame/section, or in the GBP summary).
    const risks = RISKS_AND_ALTERNATIVES.bonding.slice(0, 40);
    expect(items.filter((i) => !JSON.stringify(i.body).includes(risks)).map((i) => i.format)).toEqual([]);
    expect(items.find((i) => i.format === "story")).toMatchObject({ compliance_passed: false });
    expect(items.filter((i) => i.compliance_passed).every((i) => (i.compliance as { status: string }).status === "needs_clinician_signoff")).toBe(true);
    expect(items.every((i) => (i.compliance as { disclosures: string[] }).disclosures.join(" ").includes("GDC 123456"))).toBe(true);

    // 4. Ready for Review card.
    const review = { id: K, title: "Composite bonding", status: "ready_for_review" as const, isClinical: true, createdAt: "2026-12-13T10:00:00Z", openEditRequests: 0, items: items.map((i) => ({ id: i.id as string, format: i.format as KitFormat, status: i.status as string, compliancePassed: i.compliance_passed as boolean, complianceStatus: (i.compliance as { status: "pass" }).status, blockers: 0, scheduledFor: null })) };
    expect(kitCardModel(review, { canApproveClinical: false }).primary.label).toBe("Waiting for a clinician");
    const card = kitCardModel(review, { canApproveClinical: true });
    expect(card.tabs).toHaveLength(8);
    expect(card.primary.label).toBe("Approve 7 & schedule");
    expect(card.statusLabel).toBe("Ready for review · 1 needs revision");

    // 5. Pack refused before sign-off; clinician approves; pack built.
    expect(await buildKitPack(P, K)).toMatchObject({ ok: false });
    const approved = await approveKit(P, K, "clinician-1");
    expect(approved).toMatchObject({ approved: 7, skipped: [{ format: "story" }] });
    const pack = await buildKitPack(P, K);
    if (!pack.ok) throw new Error(pack.message);
    const zip = unzip(pack.bytes);
    expect(Object.keys(zip).filter((f) => f.startsWith("0")).map((f) => f.split("/")[0])).toEqual(
      expect.arrayContaining(["01-carousel", "02-reel", "03-google-business-profile", "04-newsletter", "05-follow-up-email", "06-waiting-room-tv", "07-flyer"]),
    );
    expect(Object.keys(zip).some((f) => f.includes("story"))).toBe(false);
    expect(zip["README.txt"]).toMatch(/GDC 123456/);
    expect(zip["README.txt"]).toMatch(/Not included:[\s\S]*Needs revision/);
    expect(zip["07-flyer/flyer-a5.pdf"].startsWith("%PDF-")).toBe(true);
    expect(zip["01-carousel/slide-1.png"]).toContain('data-role="compliance"');
    expect(zip["04-newsletter/newsletter.html"]).toContain("Is it right for you?");
    expect(db.tables.media_assets.every((a) => a.clinical_lock)).toBe(true);

    // 6. UK calendar: a 23:30 UTC post the night the clocks go forward lands on Monday 29 March.
    const cal = buildCalendar("month", "2027-03-01", db.tables.scheduled_posts.map((p) => ({ id: p.id as string, at: p.scheduled_for as string, title: "Bonding", format: "carousel", status: "queued" })), new Date("2026-12-13T12:00:00Z"));
    expect(cal.weeks.flat().find((d) => d.date === "2027-03-29")!.events).toHaveLength(1);

    // 7. Edit request: practice asks, founder resolves, reply is stored for the card.
    db.tables.edit_requests.push({ id: "33333333-3333-4333-8333-333333333333", practice_id: P, kit_id: K, note: "[Story] Please remove the guarantee", status: "open", response: null });
    expect(await updateEditRequest({ id: "33333333-3333-4333-8333-333333333333", status: "done", response: "Removed; the story is ready to approve." }, "founder")).toEqual({ ok: true, message: "Resolved." });
    expect(db.tables.edit_requests[0]).toMatchObject({ status: "done", response: "Removed; the story is ready to approve." });
  });
});
