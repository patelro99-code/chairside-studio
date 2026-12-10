import { describe, expect, it } from "vitest";
import { formatBytes, quotaPercent, stepIndex } from "../src/lib/storage-format";

describe("quota display", () => {
  it("formats sizes and percentages, tolerating providers with no fixed limit", () => {
    expect(formatBytes(null)).toBe("–");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(15 * 1024 ** 3)).toBe("15 GB");
    expect(quotaPercent(750, 1000)).toBe(75);
    expect(quotaPercent(1200, 1000)).toBe(100);
    expect(quotaPercent(750, null)).toBeNull();
    expect(quotaPercent(null, 1000)).toBeNull();
  });
});

describe("live feed steps", () => {
  it("orders pipeline steps and marks failures", () => {
    expect(["new", "cleaned", "classified", "paired", "done"].map(stepIndex)).toEqual([0, 1, 2, 3, 4]);
    expect(stepIndex("failed")).toBe(-1);
  });
});
