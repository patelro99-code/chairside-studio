import { describe, expect, it } from "vitest";
import { aiAllowance, aiEditAllowed, aiEditPrompt, clampLook, isNeutral, lookToFilter, NEUTRAL, PRESETS } from "../src";

describe("looks", () => {
  it("neutral is a no-op and presets produce filters", () => {
    expect(lookToFilter(NEUTRAL)).toBe("none");
    expect(isNeutral(PRESETS.natural.look)).toBe(true);
    expect(lookToFilter(PRESETS.bright.look)).toMatch(/brightness\(1\.15/);
    expect(lookToFilter(PRESETS.mono.look)).toContain("grayscale(1)");
    expect(lookToFilter(PRESETS.warm.look)).toContain("sepia(");
    expect(lookToFilter(PRESETS.cool.look)).toContain("hue-rotate(-");
  });
  it("clamps hostile values", () => {
    expect(clampLook({ exposure: 9, vignette: -3, contrast: Number.NaN })).toMatchObject({ exposure: 1, vignette: 0, contrast: 0 });
  });
});

describe("AI edits", () => {
  it("always carries the do-not-change-people rule", () => {
    expect(aiEditPrompt("tidy", null)).toMatch(/do not change faces, skin, teeth/);
    expect(aiEditPrompt(null, "Add a plant by the window")).toMatch(/do not change faces/);
    expect(() => aiEditPrompt(null, "  ")).toThrow(/Describe/);
  });
  it("refuses requests that would retouch a person or a result", () => {
    expect(aiEditAllowed("make her teeth whiter")).toBe(false);
    expect(aiEditAllowed("smooth the skin")).toBe(false);
    expect(aiEditAllowed("make the before photo look better")).toBe(false);
    expect(aiEditAllowed("add plants to the reception desk")).toBe(true);
  });
  it("AI is a Studio Pro (and pilot) feature", () => {
    expect(aiAllowance("studio", false).image_edit).toBe(0);
    expect(aiAllowance("studio_pro", false).video_gen).toBeGreaterThan(0);
    expect(aiAllowance("studio", true).voiceover).toBeGreaterThan(0);
  });
});
