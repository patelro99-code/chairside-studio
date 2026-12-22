import { describe, expect, it } from "vitest";
import { ALL_REGIONS, checkCompliance, compliantBody, compliantText, draftText, landingPageDraft, landingText, compliantLanding, ruleIsStale, RULES_CHECKED_ON, swapsFor, type ComplianceContext, type ContentBody } from "../src/index";

const base: ComplianceContext = { region: "uk", practiceName: "Alpha", nhsStatus: "private", clinicians: [], usesPatientImage: false, isBeforeAfter: false, identifiableImage: false, consentRecorded: true, mentionsPrice: false, enforcement: "signoff" };
const check = (text: string, c: Partial<ComplianceContext> = {}) => checkCompliance(text, { ...base, ...c });
const body = (o: Partial<ContentBody>): ContentBody => ({ title: "", hook: "", caption: "", hashtags: [], altText: "", frames: [], sections: [], callToAction: "", ...o }) as ContentBody;

describe("ratings", () => {
  it.each([
    ["Come and meet our new receptionist, Sam.", "green", []],
    ["We're open late on Thursdays.", "green", []],
    ["Dental implants replace missing teeth.", "green", ["clinical_claim"]],
    ["Whitening is £299 this month.", "green", ["clinical_claim", "offer"]],
    ["We are the best team in town.", "amber", []],
    ["Botox available now.", "red", ["clinical_claim"]],
    ["Guaranteed results.", "red", []],
    ["Our implant specialist is here.", "red", ["clinical_claim"]],
  ] as const)("%s → %s", (text, rating, signoff) => {
    const r = check(text);
    expect(r).toMatchObject({ passed: true, rating, signoff });
    expect(r.status).toBe(rating === "green" && !signoff.length ? "pass" : "needs_clinician_signoff");
  });
  it("every UK, AU, PT and BR notice names its source and the day it was read", () => {
    for (const f of check("The best painless Botox, guaranteed.").findings) expect(f.source).toMatchObject({ url: expect.stringMatching(/^https:/), checkedOn: RULES_CHECKED_ON });
    expect(ruleIsStale("2026-12-23", new Date("2027-03-01"))).toBe(false);
    expect(ruleIsStale("2026-12-23", new Date("2027-04-01"))).toBe(true);
  });
  it("reads hashtags too", () => {
    expect(check(draftText(body({ caption: "Hello", hashtags: ["#bestdentist"] }))).rating).toBe("amber");
    expect(check(draftText(body({ caption: "Hello", hashtags: ["#botoxlondon"] }))).rating).toBe("red");
  });
  it("says it holds no rules for a country instead of calling clinical content fine", () => {
    expect(check("Dental implants replace missing teeth.", { region: "global" })).toMatchObject({ rating: "amber", findings: [{ rule: "global.no_rules" }] });
    expect(check("Meet Sam.", { region: "global" }).rating).toBe("green");
  });
  it("marks edited-elsewhere designs for a named approver", () => {
    expect(check("Meet Sam.", { editedOutside: true }).signoff).toEqual(["edited_outside"]);
  });
});

describe("rules nobody can sign away", () => {
  it.each([
    ["patient photo without consent", "Hello", { usesPatientImage: true, consentRecorded: false }, "all.patient_consent"],
    ["AI picture as a before and after", "Before and after bonding", { illustrativeImages: true }, "all.ai_result"],
    ["AI picture as a real patient", "One of our real patients shows her new smile", { illustrativeImages: true }, "all.ai_result"],
    ["star rating", "★★★★★ Lovely team", {}, "all.invented_review"],
    ["quoted review", "“I would never go anywhere else now” – Sarah T.", {}, "all.invented_review"],
    ["our patients say", "Our patients say we listen", {}, "all.invented_review"],
  ] as const)("%s", (_n, text, ctx, rule) => {
    for (const region of ALL_REGIONS) {
      const r = check(text, { ...ctx, region });
      expect(r.passed, region).toBe(false);
      expect(r.findings.some((f) => f.protected && (f.rule === rule || f.category === "consent" || f.rule === "us.hipaa_authorization")), region).toBe(true);
    }
  });
  it("doesn't mistake everyday wording for a fake result", () => {
    for (const t of ["Brush before bed and after breakfast.", "What to do before and after your appointment.", "Results vary from person to person."]) expect(check(t, { illustrativeImages: true }).passed, t).toBe(true);
  });
});

describe("switch wording", () => {
  it("every replacement sentence is itself free of notices", () => {
    for (const region of ALL_REGIONS) for (const { rule, swap } of swapsFor(region)) expect(check(swap, { region }).findings.filter((f) => f.rule !== "global.no_rules"), `${region} ${rule}`).toEqual([]);
  });
  it("changes only the flagged sentences", () => {
    expect(compliantText("We open at nine. We're the best in town! Call us.", "uk")).toBe("We open at nine. Ask us about our team's training and experience. Call us.");
    expect(compliantText("We open at nine.\n\nCall us.", "uk")).toBe("We open at nine.\n\nCall us.");
  });
  it("turns a red draft green, with the balance line where it was missing", () => {
    const b = body({ title: "Painless implants", caption: "Guaranteed implants from the best team.\n\nBook now.", hashtags: ["#bestdentist", "#dentist"], frames: [{ heading: "Hi", body: "Completely safe for everyone." }] as never });
    const r = check(draftText(compliantBody(b, "uk", true)), { treatmentContent: true });
    expect(r).toMatchObject({ passed: true, rating: "green", signoff: ["clinical_claim"] });
  });
  it("works on treatment pages", () => {
    const p = landingPageDraft({ treatment: "implants", practiceName: "Alpha", nhsStatus: "private" });
    expect(check(landingText(p), { treatmentContent: true }).rating).toBe("green");
    const bad = { ...p, intro: "The best implants, guaranteed. Ask us." };
    expect(check(landingText(bad), { treatmentContent: true }).rating).toBe("red");
    expect(check(landingText(compliantLanding(bad, "uk")), { treatmentContent: true }).rating).toBe("green");
  });
});
