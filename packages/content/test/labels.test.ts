import { describe, expect, it } from "vitest";
import { checkCompliance, cleanLabels, composeLabels, DEFAULT_LABELS, type LabelFacts } from "../src";

const facts: LabelFacts = { practiceName: "Riverside Dental", region: "uk", nhsStatus: "mixed", registrations: [{ name: "Dr A Shah", registration: "123456" }], patientImage: true, beforeAfter: true, price: true, illustrative: true, aiMade: true };
const off = { practiceDetails: false, resultsVary: false, consentNote: false, priceNote: false, illustrative: false, madeWithAi: false, custom: null };

describe("practice-controlled labels", () => {
  it("adds nothing when every switch is off", () => {
    expect(composeLabels(off, facts)).toEqual([]);
  });
  it("by default shows only the practice details", () => {
    expect(composeLabels(DEFAULT_LABELS, facts)).toEqual(["Riverside Dental · NHS & private · Dr A Shah GDC 123456"]);
  });
  it("adds each chosen line only where it applies", () => {
    const all = { ...off, resultsVary: true, consentNote: true, priceNote: true, illustrative: true, madeWithAi: true, custom: "Offer ends 31 Jan." };
    expect(composeLabels(all, facts)).toEqual(["Individual results vary. Shared with the patient's consent. Prices from; final cost confirmed after assessment. Images are illustrative. Made with AI. Offer ends 31 Jan."]);
    expect(composeLabels(all, { ...facts, patientImage: false, beforeAfter: false, price: false, illustrative: false, aiMade: false })).toEqual(["Offer ends 31 Jan."]);
  });
  it("uses neutral wording outside the UK", () => {
    expect(composeLabels(DEFAULT_LABELS, { ...facts, region: "global" })).toEqual(["Riverside Dental · Dr A Shah Reg. 123456"]);
  });
  it("cleans stored settings", () => {
    expect(cleanLabels({ madeWithAi: true, custom: "  <b>Hi</b>  there " })).toEqual({ ...DEFAULT_LABELS, madeWithAi: true, custom: "bHi/b there" });
    expect(cleanLabels(null)).toEqual(DEFAULT_LABELS);
  });
});

describe("notices (what the app runs)", () => {
  const base = { practiceName: "Riverside Dental", nhsStatus: null, clinicians: [{ name: "Dr A Shah", registration: null }], usesPatientImage: false, isBeforeAfter: false, identifiableImage: false, consentRecorded: false, mentionsPrice: false, treatmentContent: true };
  it("turns regional rules into notices that can be signed, not blocks", () => {
    const r = checkCompliance("The best painless veneers, guaranteed results.", { ...base, region: "uk", enforcement: "signoff" });
    expect(r.passed).toBe(true);
    expect(r.status).toBe("needs_clinician_signoff");
    expect(r.rating).toBe("red");
    expect(r.findings.length).toBeGreaterThan(2);
    expect(r.findings.every((f) => f.severity === "warn")).toBe(true);
    expect(r.summary).toMatch(/Red notice/);
  });
  it("still blocks a real patient's before/after without consent, and retouched results, in every region", () => {
    for (const region of ["uk", "global", "us"] as const) {
      const noConsent = checkCompliance("Before and after", { ...base, region, enforcement: "signoff", usesPatientImage: true, isBeforeAfter: true });
      expect(noConsent.passed).toBe(false);
      const retouched = checkCompliance("Before and after", { ...base, region, enforcement: "signoff", usesPatientImage: true, isBeforeAfter: true, consentRecorded: true, beforeAfterUnaltered: false });
      expect(retouched.passed).toBe(false);
    }
  });
  it("strict mode is unchanged", () => {
    expect(checkCompliance("The best veneers", { ...base, region: "uk" }).passed).toBe(false);
  });
});
