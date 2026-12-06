import { describe, expect, it } from "vitest";
import {
  AESTHETICS,
  checkCompliance,
  contrastBetween,
  draftText,
  libraryDraft,
  parseCommand,
  parseTweak,
  readableOn,
  renderDesignSvg,
  renderFrameSvg,
  resolveTheme,
  slotsForSchedule,
  suggestWatchFolders,
  tagsFromName,
  ukOffsetMinutes,
  weeklyTopics,
  type Aesthetic,
} from "../src/index";

const brand = {
  color_primary: "#0F4C5C",
  color_secondary: "#7FB3C2",
  color_accent: "#E9C46A",
  color_surface: "#FAFAF7",
  color_text: "#1D2A30",
  heading_font: "Inter",
  body_font: "Inter",
  style_preset: "clinical_minimalist",
};

describe("single-command orchestrator", () => {
  it("plans a multi-format implant pack with photos and an A5 flyer", () => {
    const p = parseCommand("Create an Instagram carousel, a waiting-room TV slide, and an A5 reception flyer explaining dental implants using my latest implant photos.");
    expect(p.deliverables.map((d) => d.format).sort()).toEqual(["carousel", "leaflet", "tv_video"]);
    expect(p.deliverables.find((d) => d.format === "leaflet")!.paperSize).toBe("A5");
    expect(p.category).toBe("implants");
    expect(p.photos).toBe("latest");
    expect(p.topic.toLowerCase()).toContain("dental implants");
    expect(p.schedule).toBeNull();
    expect(p.wantsQr).toBe(true);
  });

  it("plans a scheduled week of goodwill posts", () => {
    const p = parseCommand("Build a week of goodwill posts about gum health and schedule them for Mon/Wed/Fri at 6pm.");
    expect(p.deliverables).toEqual([{ format: "social_post", count: 3 }]);
    expect(p.schedule).toEqual({ days: [1, 3, 5], hour: 18, minute: 0 });
    expect(p.category).toBe("hygiene");
    expect(p.summary).toMatch(/Mon\/Wed\/Fri at 18:00/);
  });

  it("plans a whitening newsletter block with QR matching the brand", () => {
    const p = parseCommand("Make a whitening consultation newsletter block with a QR code matching our website");
    expect(p.deliverables).toEqual([{ format: "newsletter", count: 1 }]);
    expect(p.category).toBe("whitening");
    expect(p.wantsQr).toBe(true);
    expect(p.aesthetic).toBeNull();
  });

  it("understands counts, aesthetics, audiences and photo opt-out", () => {
    const p = parseCommand("3 bold Instagram posts and two stories about aligners for referring dentists, text only");
    expect(p.deliverables).toEqual([
      { format: "story", count: 2 },
      { format: "social_post", count: 3 },
    ]);
    expect(p.aesthetic).toBe("vibrant_clinic");
    expect(p.audience).toBe("referring_dentists");
    expect(p.photos).toBe("none");
    expect(p.category).toBe("orthodontics");
  });

  it("defaults sensibly for vague requests and packs", () => {
    expect(parseCommand("something about healthy teeth").deliverables.map((d) => d.format)).toEqual(["social_post", "story"]);
    expect(parseCommand("Implant education pack").deliverables.map((d) => d.format)).toEqual(["carousel", "story", "tv_video", "leaflet"]);
    expect(parseCommand("a4 poster on whitening").deliverables[0]).toEqual({ format: "leaflet", count: 1, paperSize: "A4" });
  });

  it("turns a weekly schedule into upcoming UK-time slots", () => {
    const now = new Date("2026-12-07T10:00:00Z"); // Monday, GMT
    const slots = slotsForSchedule({ days: [1, 3, 5], hour: 18, minute: 0 }, 3, now, ukOffsetMinutes);
    expect(slots.map((s) => s.toISOString())).toEqual(["2026-12-07T18:00:00.000Z", "2026-12-09T18:00:00.000Z", "2026-12-11T18:00:00.000Z"]);
    const summer = slotsForSchedule({ days: [3], hour: 18, minute: 0 }, 1, new Date("2026-07-01T00:00:00Z"), ukOffsetMinutes);
    expect(summer[0].toISOString()).toBe("2026-07-01T17:00:00.000Z");
  });
});

describe("tweak with a prompt", () => {
  it.each([
    ["make it warmer", { aesthetic: "warm_family" }],
    ["bolder and more colourful please", { aesthetic: "vibrant_clinic" }],
    ["swap the photo", { swapPhoto: true }],
    ["remove the photo", { removePhoto: true }],
    ["shorter, less text", { shorter: true }],
    ["use a navy accent", { colour: "#1E3A5F" }],
  ])("%s", (prompt, expected) => {
    expect(parseTweak(prompt)).toMatchObject(expected);
  });
  it("captures exact headline text and falls back to a fresh variation", () => {
    expect(parseTweak('change the headline to "Your new smile, planned with care"').headline).toBe("Your new smile, planned with care");
    expect(parseTweak("hmm, try again")).toMatchObject({ regenerate: true });
  });
});

describe("designs in four aesthetics", () => {
  const theme = resolveTheme(brand, null, false);
  const frame = { heading: "Life with a dental implant", body: "Healing usually takes three to six months while the bone bonds to the implant." };
  const photo = "data:image/png;base64,AAAA";

  it.each(Object.keys(AESTHETICS) as Aesthetic[])("%s renders valid SVG with the compliance footer", (a) => {
    for (const format of ["social_post", "story", "tv_video"] as const) {
      const svg = renderDesignSvg(frame, { format, theme, aesthetic: a, practiceName: "Alpha", disclosure: "Alpha · NHS & private · Dr A GDC 123456", imageHref: photo, kicker: "Patient guide" });
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).toContain("GDC 123456");
      expect(svg).toContain("NHS &amp; private");
      expect((svg.match(/<svg/g) ?? []).length).toBe((svg.match(/<\/svg>/g) ?? []).length);
    }
  });

  it("renders before/after splits and QR codes", () => {
    const svg = renderFrameSvg(frame, { format: "tv_video", theme, practiceName: "A", disclosure: "A", imageHref: photo, afterImageHref: photo, qrSvgInner: '<svg viewBox="0 0 29 29"><path d="M0 0h1v1H0z"/></svg>', aesthetic: "vibrant_clinic" });
    expect(svg).toContain("BEFORE");
    expect(svg).toContain("AFTER");
    expect(svg).toContain("SCAN TO LEARN MORE");
  });

  it("defaults the aesthetic from the Brand Kit style and keeps text readable on any brand colour", () => {
    expect(renderFrameSvg(frame, { format: "social_post", theme: resolveTheme({ ...brand, style_preset: "modern_bold" }, null, false), practiceName: "A", disclosure: "A" })).toContain('id="bg"');
    for (const bg of ["#FFFF66", "#0F4C5C", "#E9C46A", "#111111"]) expect(contrastBetween(readableOn(bg), bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("autopilot weekly pack and cloud folder discovery", () => {
  it("leads with the seasonal theme and varies topics", () => {
    const w = weeklyTopics(new Date("2026-10-05T00:00:00Z"), ["implants"]);
    expect(w).toHaveLength(3);
    expect(w[0].topic).toMatch(/Halloween/);
    expect(new Set(w.map((x) => x.category)).size).toBe(3);
    for (const x of w) {
      const d = libraryDraft({ format: "social_post", category: x.category, practiceName: "Alpha", seed: x.topic });
      expect(checkCompliance(draftText(d), { region: "uk", practiceName: "Alpha", nhsStatus: "mixed", clinicians: [], usesPatientImage: false, isBeforeAfter: false, identifiableImage: false, consentRecorded: false, mentionsPrice: false }).passed).toBe(true);
    }
  });

  it("auto-detects likely clinical photo folders and ignores the rest", () => {
    const folders = [{ name: "Accounts" }, { name: "Marketing" }, { name: "Clinical Photos - Consented" }, { name: "Before & After" }, { name: "HR" }];
    expect(suggestWatchFolders(folders).map((f) => f.name)).toEqual(["Clinical Photos - Consented", "Before & After", "Marketing"]);
  });

  it("tags photos by treatment from file names", () => {
    expect(tagsFromName("UR1 implant crown after.jpg")).toEqual(expect.arrayContaining(["implants", "after"]));
    expect(tagsFromName("Invisalign case 3 before.heic")).toEqual(expect.arrayContaining(["orthodontics", "aligners", "before"]));
    expect(tagsFromName("veneers smile.png")).toEqual(expect.arrayContaining(["bonding", "veneers"]));
    expect(tagsFromName("IMG_1234.jpg")).toEqual([]);
  });
});

describe("private knowledge base never leaks", () => {
  it("removes sentences that mention the seminar source", async () => {
    const { scrubInternalRefs } = await import("../src/index");
    const b = scrubInternalRefs({
      title: "Implants",
      hook: "As taught at the UCL Eastman seminar, implants heal over months.",
      caption: "Healing takes three to six months.\n\nSee slide 14 of the lecture.",
      callToAction: "Ask us.",
      altText: "Graphic",
      frames: [{ heading: "UCL seminar notes", body: "Smoking affects healing. This was covered in the treatment planning seminar." }],
      sections: [{ heading: "Healing", body: "From the lecture slides 4-6." }],
    });
    expect(JSON.stringify(b)).not.toMatch(/UCL|Eastman|seminar|lecture|slide/i);
    expect(b.frames[0]).toEqual({ heading: "Good to know", body: "Smoking affects healing." });
    expect(b.caption).toBe("Healing takes three to six months.");
    expect(b.sections).toEqual([]);
  });
});
