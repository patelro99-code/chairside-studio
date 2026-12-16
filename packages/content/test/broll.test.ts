import { describe, expect, it } from "vitest";
import { brollPrompts, cleanCaption, splitBeats, timedCaptions } from "../src/broll";

describe("caption to video scenes", () => {
  it("strips links, tags and emoji", () => {
    expect(cleanCaption("Brighter smile ✨ book at https://x.co/a #smile @arc")).toBe("Brighter smile book at");
  });
  it("splits into the asked number of beats", () => {
    expect(splitBeats("One. Two. Three. Four.", 2)).toEqual(["One. Two.", "Three. Four."]);
    expect(splitBeats("Just one line", 3)).toEqual(["Just one line"]);
    expect(splitBeats("", 2)).toEqual([]);
  });
  it("makes one guarded prompt per beat, within Runway's limit", () => {
    const p = brollPrompts("Nervous about the dentist? We take it slowly. You stay in control. " + "Long words ".repeat(200), 3, "Test Dental");
    expect(p).toHaveLength(3);
    for (const x of p) {
      expect(x.length).toBeLessThanOrEqual(1000);
      expect(x).toMatch(/no before-and-after/i);
      expect(x).toMatch(/No on-screen text/);
    }
    expect(p[0]).toMatch(/^Opening shot/);
    expect(brollPrompts("#tags #only ✨", 2)).toEqual([]);
  });
  it("spreads the script evenly over the clip time", () => {
    const c = timedCaptions("one two three four five six seven eight", 2, 10, 4);
    expect(c).toHaveLength(2);
    expect(c[0].start).toBe(2);
    expect(c[1].end).toBeCloseTo(12);
    expect(timedCaptions("", 0, 5)).toEqual([]);
  });
});
