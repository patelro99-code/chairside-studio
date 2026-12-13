import { describe, expect, it } from "vitest";
import { CATEGORIES, checkCompliance, draftText, FORMATS, libraryDraft, type ComplianceContext, type ContentFormat } from "../src/index";

const base: ComplianceContext = {
  region: "uk",
  practiceName: "Alpha Dental",
  nhsStatus: "mixed",
  clinicians: [{ name: "Dr A Example", registration: "123456" }],
  usesPatientImage: false,
  isBeforeAfter: false,
  identifiableImage: false,
  consentRecorded: true,
  mentionsPrice: false,
};
const rules = (text: string, c: Partial<ComplianceContext> = {}) => checkCompliance(text, { ...base, ...c }).findings.map((f) => f.rule);

describe("stricter GDC / ASA rules", () => {
  it.each([
    ["Instant results in one visit", "uk.instant"],
    ["Straighter teeth overnight smile", "uk.instant"],
    ["A miracle for your smile", "uk.miracle"],
    ["A life-changing treatment", "uk.miracle"],
    ["Completely safe for everyone", "uk.absolute_safety"],
    ["There are no side effects", "uk.absolute_safety"],
    ["Cheaper than other practices", "uk.comparative"],
    ["Unbeatable value", "uk.comparative"],
  ])("blocks “%s” (%s)", (text, rule) => {
    const r = checkCompliance(text, base);
    expect(r.passed).toBe(false);
    expect(r.status).toBe("needs_revision");
    expect(r.findings.find((f) => f.rule === rule)).toMatchObject({ severity: "block", fix: expect.any(String) });
  });

  it.each([
    ["Get your perfect smile", "uk.perfect"],
    ["98% of patients would recommend us", "uk.stats"],
    ["Read our 5-star reviews", "uk.testimonial"],
  ])("flags “%s” to double-check (%s)", (text, rule) => {
    const r = checkCompliance(text, base);
    expect(r.passed).toBe(true);
    expect(r.findings.find((f) => f.rule === rule)?.severity).toBe("warn");
    expect(r.summary).toMatch(/double-check/);
  });

  it("requires a risk/benefit balance for treatment promotion and before/after", () => {
    expect(rules("Composite bonding reshapes chipped teeth.", { treatmentContent: true })).toContain("uk.risk_balance");
    expect(rules("Composite bonding reshapes chipped teeth. It isn't right for everyone; alternatives include whitening.", { treatmentContent: true })).not.toContain("uk.risk_balance");
    expect(rules("Before and after", { isBeforeAfter: true, usesPatientImage: true })).toContain("uk.risk_balance");
    // General education doesn't need it.
    expect(rules("Brush twice a day with fluoride toothpaste.")).not.toContain("uk.risk_balance");
  });

  it("protects before/after photos: consent and no retouching", () => {
    const ba = { isBeforeAfter: true, usesPatientImage: true };
    expect(rules("Results vary.", { ...ba, consentRecorded: false })).toContain("uk.before_after_consent");
    expect(rules("Results vary.", { ...ba, beforeAfterUnaltered: false })).toContain("uk.before_after_altered");
    expect(rules("Results vary.", { ...ba, beforeAfterUnaltered: true })).toEqual([]);
  });

  it("keeps NHS vs private clear", () => {
    expect(rules("Available on the NHS.", { nhsStatus: "private" })).toContain("uk.nhs_misleading");
    expect(rules("This treatment is private and not available on the NHS.", { nhsStatus: "private" })).not.toContain("uk.nhs_misleading");
    expect(rules("Bonding from £250 per tooth.", { nhsStatus: "mixed", mentionsPrice: true })).toContain("uk.nhs_price");
    expect(rules("Private fee from £250 per tooth.", { nhsStatus: "mixed", mentionsPrice: true })).not.toContain("uk.nhs_price");
  });

  it("gives a status that says who has to act", () => {
    expect(checkCompliance("Brush twice a day.", base).status).toBe("pass");
    expect(checkCompliance("Results vary.", { ...base, usesPatientImage: true }).status).toBe("needs_clinician_signoff");
    expect(checkCompliance("The best dentist", base)).toMatchObject({ status: "needs_revision", summary: expect.stringMatching(/^Needs revision: 1 issue \(claim\)/) });
  });
});

describe("the built-in library passes the stricter rules", () => {
  const formats = Object.keys(FORMATS) as ContentFormat[];
  it.each(CATEGORIES)("%s: every format, several variations", (category) => {
    for (const format of formats) {
      for (const seed of ["a", "b", "c"]) {
        const d = libraryDraft({ format, category, practiceName: "Alpha Dental", seed });
        const r = checkCompliance(draftText(d), base);
        const blocks = r.findings.filter((f) => f.severity === "block").map((f) => `${f.rule}: ${f.excerpt}`);
        expect(blocks, `${category}/${format}/${seed}`).toEqual([]);
      }
    }
  });
});
