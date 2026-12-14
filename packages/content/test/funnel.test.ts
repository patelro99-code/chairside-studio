import { describe, expect, it } from "vitest";
import {
  canMoveEnquiry,
  checkCompliance,
  cleanLandingContent,
  emergencyBanner,
  ENQUIRY_STAGES,
  growthStrip,
  landingPageDraft,
  landingText,
  missingBeats,
  TREATMENT_KEYS,
  type EnquiryStage,
} from "../src";

describe("treatment landing page drafts", () => {
  for (const treatment of TREATMENT_KEYS) {
    for (const nhsStatus of ["nhs", "mixed", "private"] as const) {
      it(`${treatment} (${nhsStatus}) keeps every balance beat and passes UK compliance`, () => {
        const c = landingPageDraft({ treatment, practiceName: "Riverside Dental", nhsStatus });
        expect(missingBeats(c)).toEqual([]);
        const r = checkCompliance(landingText(c), { region: "uk", practiceName: "Riverside Dental", nhsStatus, clinicians: [], usesPatientImage: false, isBeforeAfter: false, identifiableImage: false, consentRecorded: false, mentionsPrice: false, treatmentContent: true });
        expect(r.findings.filter((f) => f.severity === "block")).toEqual([]);
      });
    }
  }

  it("flags a page whose risks or alternatives were edited out", () => {
    const c = landingPageDraft({ treatment: "veneers", practiceName: "Riverside Dental", nhsStatus: "private" });
    const stripped = { ...c, sections: c.sections.filter((s) => !/risk|alternative/i.test(s.heading)), faqs: [] };
    expect(missingBeats(stripped)).toEqual(expect.arrayContaining(["risks", "alternatives"]));
  });

  it("cleans edits to plain, bounded text", () => {
    const c = cleanLandingContent({ headline: "<b>Veneers</b>", intro: "x".repeat(5000), sections: [{ heading: "A", body: "B" }, { heading: "", body: "no heading" }], faqs: [{ q: "Q?", a: "A." }], cta: "" });
    expect(c?.headline).toBe("bVeneers/b");
    expect(c?.intro).toHaveLength(1200);
    expect(c?.sections).toHaveLength(1);
    expect(c?.cta).toBe("Ask about a consultation");
    expect(cleanLandingContent({ headline: "", intro: "x" })).toBeNull();
  });

  it("emergency text is fixed and points to NHS 111 and 999", () => {
    expect(emergencyBanner("Riverside Dental", "01234 567890")).toMatch(/call Riverside Dental on 01234 567890.*NHS 111.*999/);
    expect(emergencyBanner("Riverside Dental", null)).toMatch(/call Riverside Dental\. Out of hours, call NHS 111/);
  });
});

describe("enquiry stage moves", () => {
  const all: EnquiryStage[] = [...ENQUIRY_STAGES, "no_show", "not_proceeding", "erased"];
  it("allows forward jumps from the weekly check-in, never backward", () => {
    expect(canMoveEnquiry("new", "consult_booked")).toBe(true);
    expect(canMoveEnquiry("new", "treatment_started")).toBe(true);
    expect(canMoveEnquiry("consult_attended", "contacted")).toBe(false);
    expect(canMoveEnquiry("treatment_started", "consult_booked")).toBe(false);
  });
  it("a missed consultation can be rebooked or move on, and closed enquiries only erase", () => {
    expect(canMoveEnquiry("consult_booked", "no_show")).toBe(true);
    expect(canMoveEnquiry("consult_attended", "no_show")).toBe(false);
    expect(canMoveEnquiry("no_show", "consult_booked")).toBe(true);
    expect(canMoveEnquiry("no_show", "treatment_started")).toBe(true);
    expect(canMoveEnquiry("no_show", "contacted")).toBe(false);
    for (const to of all) {
      expect(canMoveEnquiry("not_proceeding", to)).toBe(to === "erased");
      expect(canMoveEnquiry("treatment_started", to)).toBe(to === "erased");
      expect(canMoveEnquiry("erased", to)).toBe(false);
    }
  });
});

describe("growth strip", () => {
  const row = (week: string, o: Partial<Record<string, number | null>> = {}) => ({ week_start: week, scans: 0, clicks: 0, enquiries: 0, booked: 0, started: 0, not_proceeding: 0, unlogged: 0, pipeline_pence: null, ...o }) as never;
  it("never shows a reported pipeline of zero when enquiries are unlogged", () => {
    const g = growthStrip([row("2026-12-07", { scans: 12, clicks: 30, enquiries: 3, unlogged: 3 })]);
    expect(g.observed).toEqual({ scans: 12, clicks: 30, enquiries: 3 });
    expect(g.reported).toBeNull();
    expect(g.note).toMatch(/3 enquiries are unlogged/);
  });
  it("sums the last four weeks and keeps reported figures separate", () => {
    const g = growthStrip([row("2026-11-02", { enquiries: 9, booked: 9 }), row("2026-11-30", { enquiries: 2, booked: 1, started: 1, pipeline_pence: 250000 }), row("2026-12-07", { enquiries: 1, booked: 1, pipeline_pence: 50000 }), row("2026-11-23"), row("2026-11-16")]);
    expect(g.observed.enquiries).toBe(3);
    expect(g.reported).toEqual({ booked: 2, started: 1, notProceeding: 0, pipelinePence: 300000 });
    expect(g.note).toBe("Up to date.");
  });
});
