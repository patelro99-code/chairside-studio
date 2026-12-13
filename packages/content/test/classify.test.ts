import { describe, expect, it } from "vitest";
import {
  assignStages,
  boxesOverlap,
  canGenerate,
  caseRefOf,
  combineClassification,
  FORMATS,
  nameSignal,
  nextCaseStatus,
  parseVisionAnswer,
  renderDesignSvg,
  resolveTheme,
  type Aesthetic,
  type ContentFormat,
} from "../src/index";
import { brand } from "./fixtures";

describe("name signals", () => {
  it.each([
    ["All-on-4 upper final.jpg", "full_arch", "after"],
    ["pt 12 Invisalign before.HEIC", "invisalign", "before"],
    ["composite edge bonding_pre-op.jpg", "bonding", "before"],
    ["AirFlow GBT result.jpg", "hygiene", "after"],
    ["Team Christmas party.jpg", "team_lifestyle", null],
    ["IMG_4821.JPG", "unclassified", null],
  ])("%s → %s / %s", (name, type, stage) => {
    const s = nameSignal(name);
    expect(s.caseType).toBe(type);
    expect(s.stage ?? null).toBe(stage);
  });

  it("uses the folder too, with the file name winning on stage", () => {
    expect(nameSignal("IMG_1.jpg", "/Cases/Bonding/Before")).toMatchObject({ caseType: "bonding", stage: "before" });
    expect(nameSignal("after.jpg", "/Cases/Bonding/Before").stage).toBe("after");
  });

  it("doesn't mistake words that merely contain stage words", () => {
    expect(nameSignal("aftercare leaflet.jpg").stage).toBeNull();
    expect(nameSignal("prefinal.jpg").stage).toBeNull();
  });

  it("keeps only the digits of a case number", () => {
    expect(caseRefOf("Case 0042 before Jane.jpg")).toBe("case-42");
    expect(caseRefOf("pt-7 after.jpg")).toBe("case-7");
    expect(caseRefOf("smile.jpg")).toBeNull();
  });
});

describe("combining vision, name and folder", () => {
  const v = (caseType: string, confidence: number, extra: object = {}) => ({ caseType, confidence, clinical: true, ...extra }) as never;

  it("boosts confidence when vision and name agree", () => {
    const c = combineClassification(v("bonding", 0.7), nameSignal("bonding before.jpg"), "clinical_cases");
    expect(c).toMatchObject({ caseType: "bonding", classifiedBy: "vision", stage: "before" });
    expect(c.confidence).toBeGreaterThan(0.95);
  });

  it("refuses to guess when two confident signals disagree", () => {
    expect(combineClassification(v("invisalign", 0.8), nameSignal("bonding.jpg")).caseType).toBe("unclassified");
  });

  it("falls back to the name when vision is unavailable, slightly discounted", () => {
    const c = combineClassification(null, nameSignal("invisalign progress.jpg"));
    expect(c).toMatchObject({ caseType: "invisalign", classifiedBy: "name", stage: "progress" });
    expect(c.confidence).toBeCloseTo(0.765, 3);
  });

  it("is unclassified (so clinical) when nothing is confident", () => {
    expect(combineClassification(v("hygiene", 0.4), nameSignal("IMG_1.jpg"))).toMatchObject({ caseType: "unclassified", classifiedBy: null });
    expect(combineClassification(null, nameSignal("IMG_1.jpg")).caseType).toBe("unclassified");
  });

  it("respects folder purpose without letting names declassify clinical photos", () => {
    expect(combineClassification(null, nameSignal("IMG_1.jpg"), "team_lifestyle").caseType).toBe("team_lifestyle");
    // Teeth in a team folder are still clinical.
    expect(combineClassification(v("bonding", 0.9), nameSignal("IMG_1.jpg"), "team_lifestyle").caseType).toBe("bonding");
    // "team" in a file name inside a clinical folder does not make it non-clinical.
    expect(combineClassification(null, nameSignal("team smile.jpg"), "clinical_cases").caseType).toBe("unclassified");
    // Vision seeing no mouth in a clinical folder → still unclassified, never team.
    expect(combineClassification({ caseType: "team_lifestyle", confidence: 0.9, clinical: false }, nameSignal("x.jpg"), "clinical_cases").caseType).toBe("unclassified");
    expect(combineClassification({ caseType: "team_lifestyle", confidence: 0.9, clinical: false }, nameSignal("x.jpg"), "mixed").caseType).toBe("team_lifestyle");
  });

  it("validates model output", () => {
    expect(parseVisionAnswer('Sure! {"clinical":true,"case_type":"full_arch","confidence":0.82,"stage":"after","faces_visible":false}')).toEqual({
      caseType: "full_arch",
      confidence: 0.82,
      clinical: true,
      stage: "after",
      facesVisible: false,
    });
    expect(parseVisionAnswer('{"case_type":"veneers","confidence":7}')).toMatchObject({ caseType: "unclassified", confidence: 0 });
    expect(parseVisionAnswer("no json here")).toBeNull();
    expect(parseVisionAnswer("{broken")).toBeNull();
  });
});

describe("before/after pairing", () => {
  const day = (d: number) => new Date(Date.UTC(2026, 0, 1) + d * 86_400_000).toISOString();

  it("honours explicit labels", () => {
    expect(assignStages([{ assetId: "a", stage: "before", takenAt: null }, { assetId: "b", stage: "after", takenAt: null }])).toEqual({ before: ["a"], after: ["b"], other: [], method: "labels" });
  });

  it("splits unlabelled photos at the biggest capture-time gap when treatment spans 14+ days", () => {
    const p = assignStages([
      { assetId: "a1", stage: null, takenAt: day(0) },
      { assetId: "a2", stage: null, takenAt: day(0.01) },
      { assetId: "b1", stage: null, takenAt: day(90) },
      { assetId: "b2", stage: null, takenAt: day(90.02) },
    ]);
    expect(p).toEqual({ before: ["a1", "a2"], after: ["b1", "b2"], other: [], method: "capture_time" });
  });

  it("won't invent a pairing from a short span or missing times", () => {
    expect(assignStages([{ assetId: "a", stage: null, takenAt: day(0) }, { assetId: "b", stage: null, takenAt: day(3) }])).toMatchObject({ before: [], after: [], method: "none" });
    expect(assignStages([{ assetId: "a", stage: null, takenAt: null }, { assetId: "b", stage: null, takenAt: null }])).toMatchObject({ other: ["a", "b"] });
  });

  it("pairs explicitly labelled same-day captures (single-visit bonding)", () => {
    const morning = "2026-06-10T09:05:00.000Z";
    const afternoon = "2026-06-10T15:40:00.000Z";
    expect(
      assignStages([
        { assetId: "pre", stage: "before", takenAt: morning },
        { assetId: "post", stage: "after", takenAt: afternoon },
      ]),
    ).toEqual({ before: ["pre"], after: ["post"], other: [], method: "labels" });
    // The same two photos unlabelled: same day, so no honest pairing → left as "other".
    expect(
      assignStages([
        { assetId: "pre", stage: null, takenAt: morning },
        { assetId: "post", stage: null, takenAt: afternoon },
      ]),
    ).toEqual({ before: [], after: [], other: ["pre", "post"], method: "none" });
  });

  it("keeps progress shots out of before/after", () => {
    const p = assignStages([
      { assetId: "a", stage: "before", takenAt: day(0) },
      { assetId: "p", stage: "progress", takenAt: day(40) },
      { assetId: "b", stage: "after", takenAt: day(120) },
    ]);
    expect(p).toMatchObject({ before: ["a"], after: ["b"], other: ["p"] });
  });
});

describe("consent gate (app side)", () => {
  const base = { before: ["a"], after: ["b"], other: [] };
  it("waits for consent on complete clinical cases; team content needs none", () => {
    expect(nextCaseStatus({ ...base, caseType: "bonding", consent: "missing", status: "collecting" })).toBe("needs_consent");
    expect(nextCaseStatus({ ...base, caseType: "bonding", consent: "recorded", status: "needs_consent" })).toBe("ready");
    expect(nextCaseStatus({ ...base, caseType: "unclassified", consent: "missing", status: "collecting" })).toBe("needs_consent");
    expect(nextCaseStatus({ before: [], after: [], other: ["t"], caseType: "team_lifestyle", consent: "not_required", status: "collecting" })).toBe("ready");
    expect(nextCaseStatus({ before: ["a"], after: [], other: [], caseType: "bonding", consent: "recorded", status: "collecting" })).toBe("collecting");
    expect(nextCaseStatus({ ...base, caseType: "bonding", consent: "missing", status: "archived" })).toBe("archived");
  });

  it("blocks generation without consent", () => {
    expect(canGenerate({ caseType: "bonding", consent: "missing", status: "needs_consent" })).toEqual({ ok: false, reason: "Waiting for patient consent." });
    expect(canGenerate({ caseType: "bonding", consent: "missing", status: "ready" })).toEqual({ ok: false, reason: "Waiting for patient consent." });
    expect(canGenerate({ caseType: "bonding", consent: "recorded", status: "ready" })).toEqual({ ok: true });
    expect(canGenerate({ caseType: "team_lifestyle", consent: "not_required", status: "ready" })).toEqual({ ok: true });
  });
});

describe("border-only watermark", () => {
  const theme = resolveTheme(brand, null, false);
  const frame = { heading: "Composite bonding, step by step", body: "Same-day reshaping with tooth-coloured resin, without drilling healthy enamel." };
  const box = (svg: string, role: string) => {
    const m = new RegExp(`data-role="${role}"[^>]*data-box="([\\d.,-]+)"`).exec(svg);
    if (!m) return null;
    const [x, y, w, h] = m[1].split(",").map(Number);
    return { x, y, w, h };
  };
  const formats = (Object.keys(FORMATS) as ContentFormat[]).filter((f) => FORMATS[f].width && FORMATS[f].height);
  const aesthetics: Aesthetic[] = ["modern_editorial", "vibrant_clinic", "warm_family", "luxury_minimalist"];

  for (const format of formats) {
    for (const position of ["bottom_border", "top_border"] as const) {
      it(`${format} · ${position}: never overlaps the photo, before/after included`, () => {
        for (const aesthetic of aesthetics) {
          for (const after of [null, "data:image/png;base64,BBBB"]) {
            const svg = renderDesignSvg(frame, {
              format,
              theme,
              aesthetic,
              practiceName: "Alpha",
              disclosure: "Alpha Dental · NHS & private · Dr A Clinician GDC 123456",
              imageHref: "data:image/png;base64,AAAA",
              afterImageHref: after,
              watermark: { text: "@alphadental", position },
            });
            const wm = box(svg, "watermark");
            const photo = box(svg, "photo-area");
            expect(wm).not.toBeNull();
            expect(photo).not.toBeNull();
            expect(boxesOverlap(wm!, photo!)).toBe(false);
            expect(svg).toContain("GDC 123456");
          }
        }
      });
    }
  }

  it("is omitted when blank and escapes text", () => {
    const base = { format: "social_post" as const, theme, aesthetic: "modern_editorial" as const, practiceName: "A", disclosure: "A" };
    expect(renderDesignSvg(frame, { ...base, watermark: { text: "  ", position: "bottom_border" } })).not.toContain('data-role="watermark"');
    expect(renderDesignSvg(frame, { ...base, watermark: { text: "<A&B>", position: "bottom_border" } })).toContain("&lt;A&amp;B&gt;");
  });
});
