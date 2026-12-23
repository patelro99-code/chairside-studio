import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sameResult } from "@/lib/recheck";
import { sourceNote, writtenBy } from "@/lib/content/sources";

describe("today's result is what the screen shows", () => {
  it("compares results by content, not by time or key order", () => {
    const a = { rating: "green", findings: [{ rule: "x", message: "m" }], evaluatedAt: "1", status: undefined };
    expect(sameResult(a, { findings: [{ message: "m", rule: "x" }], evaluatedAt: "2", rating: "green" })).toBe(true);
    expect(sameResult(a, { ...a, rating: "amber" })).toBe(false);
  });
  it("the saved row comes back from the write itself, never from a second identical read", () => {
    const src = readFileSync(join(__dirname, "../src/lib/recheck.ts"), "utf8");
    expect(src).toMatch(/\.update\(\{ compliance[^\n]*\.select\(CHECKED_COLUMNS\)/);
  });
});

describe("where the words come from", () => {
  it("claims evidence only when sources are recorded", () => {
    for (const e of ["library", "bedrock_general"]) expect(sourceNote(e, "implants", 0)).toMatch(/No source is recorded/);
    expect(sourceNote("bedrock", "implants", 3)).toMatch(/3 passages/);
    for (const e of ["library", "bedrock", "bedrock_general", "extractive"]) for (const n of [0, 2]) expect(`${sourceNote(e, "implants", n)} ${writtenBy(e)}`).not.toMatch(/peer-reviewed|sandbox|extractor/i);
  });
});
