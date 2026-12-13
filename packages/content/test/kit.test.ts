import { describe, expect, it } from "vitest";
import {
  checkCompliance,
  coverFrame,
  draftText,
  FULL_KIT,
  gbpPostPayload,
  libraryDraft,
  planKit,
  reelPlan,
  RISKS_AND_ALTERNATIVES,
  shapeForKit,
  type CaseType,
  type ComplianceContext,
} from "../src/index";

const ctx: ComplianceContext = {
  region: "uk",
  practiceName: "Alpha Dental",
  nhsStatus: "mixed",
  clinicians: [{ name: "Dr A Example", registration: "123456" }],
  usesPatientImage: true,
  isBeforeAfter: true,
  identifiableImage: false,
  consentRecorded: true,
  mentionsPrice: false,
  treatmentContent: true,
  beforeAfterUnaltered: true,
};

describe("kit plan", () => {
  it("covers the full format suite, with before/after only on visual formats of paired clinical cases", () => {
    const p = planKit({ caseType: "bonding", paired: true });
    expect(p.map((d) => d.format)).toEqual([...FULL_KIT]);
    expect(p.filter((d) => d.beforeAfter).map((d) => d.format)).toEqual(["carousel", "reel", "story", "gbp_post", "tv_video"]);
    expect(p.find((d) => d.format === "leaflet")?.paperSize).toBe("A5");
    expect(p.find((d) => d.format === "follow_up_email")?.audience).toBe("enquirers");
    expect(planKit({ caseType: "team_lifestyle", paired: false }).some((d) => d.beforeAfter)).toBe(false);
    expect(planKit({ caseType: "bonding", paired: false }).some((d) => d.beforeAfter)).toBe(false);
    expect(planKit({ caseType: "hygiene", paired: true, paperSize: "A4" }).find((d) => d.format === "leaflet")?.paperSize).toBe("A4");
  });
});

describe("shaping drafts into a compliant kit", () => {
  const types: CaseType[] = ["bonding", "full_arch", "invisalign", "hygiene"];

  it.each(types)("%s: every kit asset passes the strict UK rules, including risk/benefit balance", (caseType) => {
    for (const d of planKit({ caseType, paired: true })) {
      const draft = libraryDraft({ format: d.format, category: caseType === "full_arch" ? "implants" : caseType === "invisalign" ? "orthodontics" : caseType === "bonding" ? "bonding" : "hygiene", practiceName: "Alpha Dental", seed: `kit-${d.format}` });
      const shaped = shapeForKit(draft, d, caseType);
      const r = checkCompliance(draftText(shaped), { ...ctx, isBeforeAfter: d.beforeAfter });
      expect(r.findings.filter((f) => f.severity === "block").map((f) => f.rule), `${caseType}/${d.format}`).toEqual([]);
      expect(r.status).toBe("needs_clinician_signoff");
    }
  });

  it("opens the carousel with a factual cover stating consent, unretouched photos and variability", () => {
    const d = planKit({ caseType: "bonding", paired: true }).find((x) => x.format === "carousel")!;
    const shaped = shapeForKit(libraryDraft({ format: "carousel", category: "bonding", practiceName: "A", seed: "x" }), d, "bonding");
    expect(shaped.frames[0]).toEqual(coverFrame("bonding", true));
    expect(shaped.frames[0].body).toMatch(/consent.*unretouched.*results vary/i);
    expect(shaped.frames.some((f) => f.heading === "Is it right for you?")).toBe(true);
    expect(shaped.frames.at(-1)?.heading).toBe("Next step");
    expect(shaped.frames.length).toBeLessThanOrEqual(8);
  });

  it("puts risks into email and print sections before the call to action", () => {
    const d = planKit({ caseType: "full_arch", paired: true }).find((x) => x.format === "follow_up_email")!;
    const shaped = shapeForKit(libraryDraft({ format: "follow_up_email", category: "implants", practiceName: "A", seed: "y" }), d, "full_arch");
    const headings = shaped.sections.map((s) => s.heading);
    expect(headings.indexOf("Is it right for you?")).toBeLessThan(headings.indexOf("Next step"));
    expect(shaped.title).toMatch(/Following up on your full-arch implants enquiry/i);
  });

  it("leaves team content without clinical caveats", () => {
    const d = planKit({ caseType: "team_lifestyle", paired: false }).find((x) => x.format === "carousel")!;
    const shaped = shapeForKit(libraryDraft({ format: "carousel", category: "preventive", practiceName: "A", seed: "z" }), d, "team_lifestyle");
    expect(shaped.frames.some((f) => f.heading === "Is it right for you?")).toBe(false);
    expect(RISKS_AND_ALTERNATIVES.team_lifestyle).toBe("");
  });
});

describe("Google Business Profile payload", () => {
  it("builds a STANDARD local post within 1,500 characters, disclosure always kept", () => {
    const p = gbpPostPayload({ summary: "x".repeat(2000), disclosure: "Alpha Dental · NHS & private · Dr A GDC 123456", ctaUrl: "https://alpha.example/bonding", imageUrl: "https://cdn.example/a.jpg" });
    expect(p.summary.length).toBeLessThanOrEqual(1500);
    expect(p.summary.endsWith("GDC 123456")).toBe(true);
    expect(p).toMatchObject({ languageCode: "en-GB", topicType: "STANDARD", callToAction: { actionType: "LEARN_MORE", url: "https://alpha.example/bonding" }, media: [{ mediaFormat: "PHOTO", sourceUrl: "https://cdn.example/a.jpg" }] });
  });

  it("falls back to CALL without a link and refuses non-https URLs", () => {
    expect(gbpPostPayload({ summary: "Hi", disclosure: "" }).callToAction).toEqual({ actionType: "CALL" });
    const bad = gbpPostPayload({ summary: "Hi", disclosure: "", ctaUrl: "http://x", action: "BOOK", imageUrl: "javascript:alert(1)" });
    expect(bad.callToAction).toBeUndefined();
    expect(bad.media).toEqual([]);
  });
});

describe("Reel plan", () => {
  const frames = [
    { heading: "Composite bonding", body: "" },
    { heading: "How it works", body: "" },
    { heading: "Is it right for you?", body: "" },
    { heading: "Next step", body: "" },
  ];
  it("moves before/after photos (never alters them) and reveals them side by side", () => {
    const r = reelPlan({ frames, before: ["b"], after: ["a"], others: [], disclosure: "GDC 123456" });
    expect(r.mode).toBe("photos");
    expect(r.shots.slice(0, 2).map((s) => s.source)).toEqual([
      { kind: "photo", assetId: "b", motion: "slow_zoom_in" },
      { kind: "photo", assetId: "a", motion: "split_reveal" },
    ]);
    expect(r.shots.at(-1)?.caption).toBe("Next step");
    expect(r.totalSeconds).toBeGreaterThanOrEqual(10);
    expect(r.totalSeconds).toBeLessThanOrEqual(60);
  });
  it("leads with the processed clip when video is available, and is script-only with no media", () => {
    expect(reelPlan({ frames, before: [], after: [], others: [], videoId: "v1", disclosure: "" }).mode).toBe("ready");
    expect(reelPlan({ frames, before: [], after: [], others: [], disclosure: "" }).mode).toBe("script");
  });
});
