import { describe, expect, it } from "vitest";
import {
  AUTOPILOT_BUNDLE,
  CATEGORIES,
  checkCompliance,
  classifyTopic,
  decideAutopilot,
  draftText,
  generalPrompt,
  isWatchableImage,
  libraryDraft,
  nextPostingSlots,
  ukOffsetMinutes,
  type ContentFormat,
} from "../src/index";

const ctx = {
  region: "uk" as const,
  practiceName: "Alpha Dental",
  nhsStatus: "mixed" as const,
  clinicians: [{ name: "Dr A", registration: "123456" }],
  usesPatientImage: true,
  isBeforeAfter: false,
  identifiableImage: false,
  consentRecorded: true,
  mentionsPrice: false,
};

describe("Tier 2 evidence library", () => {
  const formats: ContentFormat[] = ["social_post", "carousel", "story", "reel", "tv_video", "leaflet", "newsletter"];

  it.each(CATEGORIES)("%s copy passes UK compliance in every format and seed", (category) => {
    for (const format of formats) {
      for (const seed of ["a", "b", "c", "d"]) {
        const body = libraryDraft({ format, category, practiceName: "Alpha Dental", seed });
        const r = checkCompliance(draftText(body), ctx);
        expect(r.findings.filter((f) => f.severity === "block"), `${category}/${format}/${seed}`).toEqual([]);
        expect(body.title.length).toBeGreaterThan(5);
        if (["carousel", "story", "reel", "tv_video"].includes(format)) expect(body.frames.length).toBeGreaterThanOrEqual(3);
        if (format === "leaflet") expect(body.sections.length).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("varies between seeds and is stable for the same seed", () => {
    const a = libraryDraft({ format: "carousel", category: "implants", practiceName: "X", seed: "1" });
    const again = libraryDraft({ format: "carousel", category: "implants", practiceName: "X", seed: "1" });
    expect(again).toEqual(a);
    const variants = new Set(Array.from({ length: 12 }, (_, i) => JSON.stringify(libraryDraft({ format: "carousel", category: "implants", practiceName: "X", seed: String(i) }).frames)));
    expect(variants.size).toBeGreaterThan(4);
  });

  it("classifies topics, titles and file names", () => {
    expect(classifyTopic("UR6 implant crown 6 months")).toBe("implants");
    expect(classifyTopic("edge bonding upper incisors")).toBe("bonding");
    expect(classifyTopic("Whitening trays")).toBe("whitening");
    expect(classifyTopic("bleeding gums hygiene visit")).toBe("hygiene");
    expect(classifyTopic("clear aligner case")).toBe("orthodontics");
    expect(classifyTopic("IMG_2041.jpg")).toBe("preventive");
    expect(classifyTopic(null)).toBe("preventive");
  });

  it("general prompt carries UK guidance and rules", () => {
    const p = generalPrompt({ format: "story", topic: "implants", practiceName: "Alpha" });
    expect(p.system).toMatch(/mainstream UK guidance/);
    expect(p.system).toMatch(/no guarantees/);
  });
});

describe("autopilot decisions", () => {
  const base = { mode: "full" as const, syntheticSample: false, facesDetected: 0, compliancePassed: true, greenAndNonClinical: true, socialConnected: true };

  it("one-tap mode never acts alone", () => {
    expect(decideAutopilot({ ...base, mode: "one_tap" })).toMatchObject({ autoApprove: false, autoSchedule: false, autoConfirmAnonymised: false });
  });
  it("full autopilot acts only when the image is cleared and compliance passes", () => {
    expect(decideAutopilot(base)).toMatchObject({ autoApprove: true, autoSchedule: true, autoConfirmAnonymised: true });
    expect(decideAutopilot({ ...base, facesDetected: null })).toMatchObject({ autoApprove: false, autoConfirmAnonymised: false });
    expect(decideAutopilot({ ...base, facesDetected: 2 }).reason).toMatch(/2 face/);
    expect(decideAutopilot({ ...base, compliancePassed: false })).toMatchObject({ autoApprove: false, autoConfirmAnonymised: true });
    expect(decideAutopilot({ ...base, greenAndNonClinical: false })).toMatchObject({ autoApprove: false, autoSchedule: false });
    expect(decideAutopilot({ ...base, facesDetected: null, syntheticSample: true, socialConnected: false })).toMatchObject({ autoApprove: true, reason: expect.stringMatching(/simulated/) });
  });
  it("bundle covers social, story, TV and print", () => {
    expect(AUTOPILOT_BUNDLE).toEqual(["social_post", "story", "tv_video", "leaflet"]);
  });
});

describe("posting slots and watch filtering", () => {
  it("schedules weekday lunchtime/evening UK slots, spaced from existing posts", () => {
    const friday = new Date("2026-12-04T13:00:00Z"); // Friday 13:00 GMT
    const slots = nextPostingSlots(friday, [], 3);
    expect(slots.map((s) => s.toISOString())).toEqual(["2026-12-04T18:30:00.000Z", "2026-12-07T12:30:00.000Z", "2026-12-07T18:30:00.000Z"]);
    const avoid = nextPostingSlots(friday, [new Date("2026-12-04T18:00:00Z")], 1);
    expect(avoid[0].toISOString()).toBe("2026-12-07T12:30:00.000Z");
  });
  it("handles British Summer Time", () => {
    expect(ukOffsetMinutes(new Date("2026-07-01T12:00:00Z"))).toBe(60);
    expect(ukOffsetMinutes(new Date("2026-12-01T12:00:00Z"))).toBe(0);
    expect(nextPostingSlots(new Date("2026-07-01T06:00:00Z"), [], 1)[0].toISOString()).toBe("2026-07-01T11:30:00.000Z");
  });
  it("only watches real image files", () => {
    expect(isWatchableImage("IMG_1.JPG", 2_000_000)).toBe(true);
    expect(isWatchableImage("notes.pdf", 2_000)).toBe(false);
    expect(isWatchableImage(".hidden.jpg", 200_000)).toBe(false);
    expect(isWatchableImage("huge.jpg", 40 * 1024 * 1024)).toBe(false);
  });
});
