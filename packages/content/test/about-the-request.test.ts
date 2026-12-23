import { framesFor } from "../src";
import { describe, expect, it } from "vitest";
import { checkCompliance, draftText, emergencyBanner, everydayDraft, FORMATS, generalPrompt, libraryDraft, parseCommand, phoneParts, renderNewsletterHtml, sticksToTopic, subjectOf, telHref, type ComplianceContext, type ContentFormat } from "../src";

const ctx: ComplianceContext = { region: "uk", practiceName: "Riverside Dental", nhsStatus: "mixed", clinicians: [], usesPatientImage: false, isBeforeAfter: false, identifiableImage: false, consentRecorded: true, mentionsPrice: false, enforcement: "signoff" };

describe("Arc writes about what was asked", () => {
  it.each([
    ["Meet our reception team", "team"], ["Meet Priya", "team"], ["Welcome our new dental nurse", "team"], ["We're hiring a dental nurse", "jobs"],
    ["Open late on Thursdays", "hours"], ["Parking at the practice", "finding_us"], ["Feeling nervous about the dentist?", "nervous"], ["Our charity fun run", "community"],
  ])("%s is about the practice", (t, kind) => expect(subjectOf(t)).toEqual({ everyday: kind, category: null }));

  it.each([
    ["Waiting room tv on implant maintenance", "implants"], ["Nervous about dental implants?", "implants"], ["Whitening before Christmas", "whitening"], ["What the dentist checks at a check-up", "preventive"],
    ["Healthy gums and regular check-ups with QR code", "hygiene"], ["something about healthy teeth", "preventive"],
  ])("%s is about a treatment", (t, category) => expect(subjectOf(t)).toEqual({ category, everyday: null }));

  it("admits it has nothing, rather than guessing check-ups", () => {
    for (const t of ["Mouthguards for rugby", "Our new coffee machine", "Snoring"]) expect(subjectOf(t)).toBeNull();
  });

  it("the reception post is about reception, green, and needs no clinical sign-off, in every format", () => {
    for (const format of Object.keys(FORMATS) as ContentFormat[]) {
      const b = everydayDraft({ format, topic: "Meet our reception team", kind: "team", practiceName: "Riverside Dental" });
      const r = checkCompliance(draftText(b), ctx);
      expect(b.title).toBe("Meet our reception team");
      expect(draftText(b)).not.toMatch(/check-?up|fluoride|sugar|brush/i);
      expect([r.rating, r.signoff], format).toEqual(["green", []]);
      expect(framesFor(format, b)[0].heading).toBe("Meet our reception team");
      if (FORMATS[format].frames) expect(b.frames.length).toBeGreaterThanOrEqual(FORMATS[format].frames!.min);
    }
  });

  it("sign-off is not weakened: a team post that makes a clinical claim or an offer still needs it", () => {
    const b = everydayDraft({ format: "social_post", topic: "Meet our reception team", kind: "team", practiceName: "Riverside Dental" });
    expect(checkCompliance(`${draftText(b)} Ask them about implants.`, ctx).signoff).toContain("clinical_claim");
    expect(checkCompliance(`${draftText(b)} 20% off this week.`, ctx).signoff).toContain("offer");
  });

  it("a typed request keeps its own words", () => {
    expect(parseCommand("Make a post introducing our reception team").topic).toBe("Our reception team");
    expect(parseCommand("Please create an Instagram post about our new receptionist").topic).toBe("Our new receptionist");
    expect(parseCommand("A post, a story and a waiting-room TV slide about our new coffee machine").topic).toBe("Our new coffee machine");
    expect(parseCommand("Create a post: meet our reception team").everyday).toBe("team");
    expect(parseCommand("a leaflet about snoring").matched).toBe(false);
  });

  it("spots a draft that changed the subject", () => {
    const wrong = libraryDraft({ format: "social_post", category: "preventive", practiceName: "R", seed: "1" });
    expect(sticksToTopic("Meet our reception team", wrong)).toBe(false);
    expect(sticksToTopic("Regular check-ups", { ...wrong, title: "Why regular check-ups matter" })).toBe(true);
    expect(generalPrompt({ format: "social_post", topic: "x", practiceName: "R" }).system).toMatch(/exactly what TOPIC asks/);
  });
});

describe("phone numbers can be tapped", () => {
  const tels = (t: string) => phoneParts(t).filter((p) => p.tel).map((p) => p.tel);
  it("the emergency notice: the practice, 111 and 999", () => {
    const t = emergencyBanner("Riverside Dental", "01234 567890");
    expect(tels(t)).toEqual(["tel:01234567890", "tel:111", "tel:999"]);
    expect(phoneParts(t).map((p) => p.text).join("")).toBe(t);
  });
  it("other ways of writing a number, and things that aren't one", () => {
    expect(tels("Ring +44 (0)20 7946 0000 or (01632) 960 112.")).toEqual(["tel:+442079460000", "tel:01632960112"]);
    expect(tels("GDC 123456. From £1,200. In 2026. 3 to 6 months. 0.1% peroxide.")).toEqual([]);
    expect(telHref("020 7946 0000")).toBe("tel:02079460000");
  });
  it("newsletters too", () => {
    const b = everydayDraft({ format: "newsletter", topic: "Open late", kind: "hours", practiceName: "R", callToAction: "Call 01234 567890 to book." });
    const theme = { heading_font: "Inter", body_font: "Inter", headingColor: "#111", bodyColor: "#111", color_surface: "#fff", headerBackground: "#111", headerText: "#fff", footerBackground: "#111", footerText: "#fff" } as never;
    expect(renderNewsletterHtml(b, theme, { practiceName: "R", disclosure: "" })).toContain('<a href="tel:01234567890"');
  });
});
