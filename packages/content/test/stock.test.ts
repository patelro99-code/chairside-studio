import { describe, expect, it } from "vitest";
import { acceptableLibraryImage, aiImagePrompt, CATEGORIES, imageEntitlements, LIBRARY_QUERIES, monthKey } from "../src";

describe("Arc photography", () => {
  it("gives AI images to Studio Pro and pilots, the library to everyone", () => {
    expect(imageEntitlements("studio", false)).toEqual({ library: true, ai: false, aiPerMonth: 0 });
    expect(imageEntitlements("studio_pro", false).ai).toBe(true);
    expect(imageEntitlements("studio", true).aiPerMonth).toBe(60);
  });

  it("has queries for every category and none ask for teeth or results", () => {
    for (const c of CATEGORIES) {
      expect(LIBRARY_QUERIES[c].length).toBeGreaterThan(1);
      for (const q of LIBRARY_QUERIES[c]) expect(q).not.toMatch(/before|after|teeth close|veneer/i);
    }
  });

  it("filters library results that look like results, procedures or distress", () => {
    expect(acceptableLibraryImage("Senior couple laughing at dinner")).toBe(true);
    expect(acceptableLibraryImage("Teeth before and after whitening")).toBe(false);
    expect(acceptableLibraryImage("Dentist with syringe")).toBe(false);
    expect(acceptableLibraryImage("")).toBe(false);
    expect(acceptableLibraryImage(null)).toBe(false);
  });

  it("always appends the safety tail and brand colours to AI prompts", () => {
    const p = aiImagePrompt("whitening", 3, { primary: "#123456", accent: "#ABCDEF" });
    expect(p).toMatch(/No close-ups of teeth/);
    expect(p).toMatch(/no before and after/);
    expect(p).toContain("#123456");
  });

  it("buckets allowance months in London time", () => {
    expect(monthKey(new Date("2026-12-31T23:30:00Z"))).toBe("2026-12");
    expect(monthKey(new Date("2026-06-30T23:30:00Z"))).toBe("2026-07");
  });
});

import { checkCompliance } from "../src";

describe("illustrative images in compliance", () => {
  const base = { region: "uk" as const, practiceName: "Harbour", nhsStatus: "private" as const, clinicians: [], isBeforeAfter: false, identifiableImage: false, consentRecorded: true, treatmentContent: false, mentionsPrice: false };
  it("labels library/AI images as illustrative and asks for no patient consent", () => {
    const r = checkCompliance("Thinking about whitening? Ask us about risks and alternatives.", { ...base, usesPatientImage: false, illustrativeImages: true });
    expect(r.disclosures).toContain("Images are illustrative, not patient results.");
    expect(r.disclosures.join(" ")).not.toMatch(/patient consent/);
    expect(r.status).toBe("pass");
  });
});
