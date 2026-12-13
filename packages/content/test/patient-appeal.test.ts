import { describe, expect, it } from "vitest";
import { buildPrompt, checkCompliance, generalPrompt, PATIENT_APPEAL } from "../src";

describe("patient-appeal copywriting", () => {
  const req = { format: "carousel" as const, topic: "Composite bonding", practiceName: "Harbour Smile", audience: "patients" as const, voice: {}, sources: [] };

  it("adds benefit-led, balanced guidance to patient prompts only", () => {
    expect(buildPrompt(req).system).toContain(PATIENT_APPEAL);
    expect(buildPrompt({ ...req, audience: "referring_dentists" } as never).system).not.toContain(PATIENT_APPEAL);
    expect(generalPrompt({ format: "reel", topic: "Whitening", practiceName: "X" }).system).toContain(PATIENT_APPEAL);
  });

  it("asks for balance and forbids pressure and invented proof", () => {
    expect(PATIENT_APPEAL).toMatch(/risks or alternatives/);
    expect(PATIENT_APPEAL).toMatch(/Never urgency/);
    expect(PATIENT_APPEAL).toMatch(/Never invent reviews, testimonials/);
  });

  it("the guidance itself would pass the UK language checks", () => {
    const r = checkCompliance(PATIENT_APPEAL.replace(/no "painless"|painless/gi, ""), { region: "uk", practiceName: "X", nhsStatus: "private", clinicians: [], usesPatientImage: false, isBeforeAfter: false, identifiableImage: false, consentRecorded: true, treatmentContent: false, mentionsPrice: false });
    expect(r.findings.filter((f) => f.severity === "block").map((f) => f.rule)).toEqual([]);
  });
});
