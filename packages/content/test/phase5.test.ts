import { describe, expect, it } from "vitest";
import { badgeFor, buildCalendar, kitCardModel, londonDate, parseAnchor, planPack, safeName, sortFeed, type PackItem, type ReviewKit } from "../src/index";

const item = (id: string, format: string, over: Partial<ReviewKit["items"][number]> = {}) => ({
  id,
  format: format as never,
  status: "draft",
  compliancePassed: true,
  complianceStatus: "needs_clinician_signoff" as const,
  blockers: 0,
  scheduledFor: null,
  ...over,
});
const kit = (over: Partial<ReviewKit> = {}): ReviewKit => ({
  id: "k",
  title: "Composite bonding: patient case",
  status: "ready_for_review",
  isClinical: true,
  createdAt: "2026-12-13T10:00:00Z",
  openEditRequests: 0,
  items: [item("c", "carousel"), item("l", "leaflet"), item("g", "gbp_post"), item("r", "reel"), item("s", "story"), item("n", "newsletter"), item("f", "follow_up_email"), item("t", "tv_video")],
  ...over,
});

describe("Ready for Review card", () => {
  it("orders format tabs consistently and labels them for practices", () => {
    const m = kitCardModel(kit(), { canApproveClinical: true });
    expect(m.tabs.map((t) => t.label)).toEqual(["Carousel", "Reel", "Story", "Google Business Profile", "Newsletter spotlight", "Follow-up email", "Waiting-room TV", "Flyer"]);
    expect(m.counts).toEqual({ passed: 0, needs_revision: 0, notice: 0, needs_signoff: 8 });
    expect(m.primary).toEqual({ action: "approve", label: "Approve & schedule" });
    expect(m.statusLabel).toBe("Ready for review");
  });

  it("shows compliance per tab and offers to approve the rest when some need revision", () => {
    const k = kit();
    k.items[0] = item("c", "carousel", { compliancePassed: false, complianceStatus: "needs_revision", blockers: 1 });
    const m = kitCardModel(k, { canApproveClinical: true });
    expect(m.tabs[0].badge).toBe("needs_revision");
    expect(m.primary.label).toBe("Approve 7 & schedule");
    expect(m.statusLabel).toBe("Ready for review · 1 needs revision");
  });

  it("offers the pack once everything approvable is approved", () => {
    const k = kit();
    k.items = k.items.map((i) => (i.id === "s" ? { ...i, compliancePassed: false, complianceStatus: "needs_revision" as const } : { ...i, status: "approved" }));
    expect(kitCardModel(k, { canApproveClinical: true }).primary).toEqual({ action: "download", label: "Download pack" });
  });

  it("only clinicians/owners can approve clinical kits", () => {
    expect(kitCardModel(kit(), { canApproveClinical: false }).primary).toEqual({ action: "wait", label: "Waiting for a clinician" });
    // Clinical claims in a non-clinical campaign still need the owner or a clinician.
    expect(kitCardModel(kit({ isClinical: false }), { canApproveClinical: false }).primary.action).toBe("wait");
    const plain = kit({ isClinical: false, items: [item("c", "carousel", { complianceStatus: "pass", rating: "green" })] });
    expect(kitCardModel(plain, { canApproveClinical: false }).primary.action).toBe("approve");
  });

  it("moves to download once approved, and to fix when nothing passes", () => {
    expect(kitCardModel(kit({ status: "approved" }), { canApproveClinical: true }).primary).toEqual({ action: "download", label: "Download pack" });
    const bad = kit({ items: [item("c", "carousel", { compliancePassed: false })] });
    expect(kitCardModel(bad, { canApproveClinical: true }).primary.action).toBe("fix");
  });

  it("badges: non-clinical passes plainly, clinical needs sign-off", () => {
    expect(badgeFor({ compliancePassed: true, complianceStatus: "pass" }, false)).toBe("passed");
    expect(badgeFor({ compliancePassed: true, complianceStatus: null }, true)).toBe("needs_signoff");
    expect(badgeFor({ compliancePassed: false, complianceStatus: "pass" }, false)).toBe("needs_revision");
  });

  it("puts work needing action first", () => {
    const a = { status: "scheduled" as const, createdAt: "2026-12-13T12:00:00Z", id: "a" };
    const b = { status: "ready_for_review" as const, createdAt: "2026-12-10T12:00:00Z", id: "b" };
    const c = { status: "ready_for_review" as const, createdAt: "2026-12-12T12:00:00Z", id: "c" };
    expect(sortFeed([a, b, c]).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });
});

describe("download pack", () => {
  const items: PackItem[] = [
    { id: "c", format: "carousel", status: "approved", compliancePassed: true, complianceStatus: "needs_clinician_signoff", frames: 3, disclosures: ["Alpha · NHS & private · Dr A GDC 123456"], title: "Bonding carousel" },
    { id: "g", format: "gbp_post", status: "approved", compliancePassed: true, complianceStatus: "needs_clinician_signoff", frames: 1, disclosures: ["Individual results vary. Photo shared with patient consent."], title: "GBP" },
    { id: "l", format: "leaflet", status: "approved", compliancePassed: true, complianceStatus: "pass", frames: 0, paperSize: "A5", disclosures: [], title: "Flyer" },
    { id: "f", format: "follow_up_email", status: "approved", compliancePassed: true, complianceStatus: "pass", frames: 0, disclosures: [], title: "Follow-up" },
    { id: "x", format: "story", status: "draft", compliancePassed: false, complianceStatus: "needs_revision", frames: 2, disclosures: [], title: "Story" },
  ];

  it("refuses clinical packs before approval", () => {
    expect(planPack({ title: "K", status: "ready_for_review", isClinical: true, payloads: {} }, items.map((i) => ({ ...i, status: "draft" })))).toMatchObject({ allowed: false, reason: expect.stringMatching(/approved/) });
    // Partly approved: only the approved designs ship.
    const partial = planPack({ title: "K", status: "ready_for_review", isClinical: true, payloads: {} }, items.map((i) => (i.id === "c" ? i : { ...i, status: "draft" })));
    expect(partial.allowed).toBe(true);
    expect(new Set(partial.files.map((f) => f.itemId))).toEqual(new Set(["c"]));
  });

  it("lays out files by format, leaves out designs needing revision, and explains in the README", () => {
    const p = planPack({ title: "Composite bonding: patient case", status: "approved", isClinical: true, payloads: { gbp_post: {}, reel_plan: {} } }, items);
    expect(p.allowed).toBe(true);
    expect(p.files.map((f) => f.path)).toEqual([
      "01-carousel/slide-1.png",
      "01-carousel/slide-2.png",
      "01-carousel/slide-3.png",
      "01-carousel/caption.txt",
      "02-google-business-profile/frame-1.png",
      "02-google-business-profile/caption.txt",
      "02-google-business-profile/business-profile-post.json",
      "03-flyer/flyer-a5.pdf",
      "04-follow-up-email/follow-up-email.html",
    ]);
    expect(p.excluded).toEqual([{ itemId: "x", title: "Story", reason: "Needs revision" }]);
    expect(p.readme).toContain("GDC 123456");
    expect(p.readme).toContain("unretouched");
    expect(p.readme).toContain("Story: Needs revision");
  });

  it("no pack leaves before approval, and the database's refusal is respected per design", () => {
    const team = { title: "Team", status: "ready_for_review", isClinical: false, payloads: {} };
    expect(planPack(team, [{ ...items[0], status: "draft", complianceStatus: "pass" }]).allowed).toBe(false);
    const p = planPack(team, [{ ...items[0], status: "approved" }, { ...items[1], status: "approved", exportBlock: "notice: The signature for this design was withdrawn" }]);
    expect(p.excluded.some((e) => e.reason === "The signature for this design was withdrawn")).toBe(true);
    expect(p.allowed).toBe(true);
    expect(p.files.every((f) => f.itemId === "c")).toBe(true);
  });

  it("makes safe file names", () => {
    expect(safeName("Composite bonding: patient case / 1")).toBe("composite-bonding-patient-case-1");
    expect(safeName("***")).toBe("campaign");
  });
});

describe("calendar (UK time)", () => {
  const ev = (id: string, at: string) => ({ id, at, title: id, format: "carousel", status: "queued" });

  it("builds a Monday-first month grid with the right days marked", () => {
    const c = buildCalendar("month", "2026-12-13", [ev("a", "2026-12-14T09:30:00Z"), ev("b", "2026-12-14T08:00:00Z"), ev("z", "2027-01-02T10:00:00Z")], new Date("2026-12-13T10:00:00Z"));
    expect(c.title).toBe("December 2026");
    expect(c.weeks[0][0].date).toBe("2026-11-30");
    expect(c.weeks).toHaveLength(5);
    const day14 = c.weeks.flat().find((d) => d.date === "2026-12-14")!;
    expect(day14.events.map((e) => e.id)).toEqual(["b", "a"]);
    expect(c.weeks.flat().find((d) => d.date === "2026-12-13")?.isToday).toBe(true);
    expect(c.weeks.flat().find((d) => d.date === "2027-01-02")).toMatchObject({ inMonth: false });
    expect([c.prev, c.next]).toEqual(["2026-11-01", "2027-01-01"]);
  });

  it("puts late-evening UTC posts on the right UK day across the clock change", () => {
    // 23:30 UTC on 28 Mar 2027 is 00:30 BST on 29 Mar.
    expect(londonDate("2027-03-28T23:30:00Z")).toBe("2027-03-29");
    expect(londonDate("2026-12-31T23:30:00Z")).toBe("2026-12-31");
  });

  it("builds a week view and navigates by week", () => {
    const c = buildCalendar("week", "2026-12-16", [], new Date("2026-12-13T10:00:00Z"));
    expect(c.weeks).toHaveLength(1);
    expect(c.weeks[0].map((d) => d.date)).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
    expect([c.prev, c.next]).toEqual(["2026-12-07", "2026-12-21"]);
    expect(c.title).toBe("14 Dec – 20 Dec 2026");
  });

  it("ignores bad anchors", () => {
    expect(parseAnchor("<script>", new Date("2026-12-13T10:00:00Z"))).toBe("2026-12-13");
    expect(parseAnchor("2027-02-01")).toBe("2027-02-01");
  });
});
