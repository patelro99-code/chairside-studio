import { describe, expect, it } from "vitest";
import { NO_FRAMING, outputSize } from "@/lib/photo/render";

describe("photo framing", () => {
  it("keeps the original shape by default and caps the long edge", () => {
    expect(outputSize(4000, 3000, NO_FRAMING)).toEqual({ w: 2048, h: 1536 });
  });
  it("crops to the chosen aspect within the photo", () => {
    expect(outputSize(4000, 3000, { ...NO_FRAMING, aspect: 9 / 16 }, 4000)).toEqual({ w: 1688, h: 3000 });
    expect(outputSize(1000, 1000, { ...NO_FRAMING, aspect: 16 / 9 })).toEqual({ w: 1000, h: 563 });
  });
  it("swaps sides when rotated a quarter turn", () => {
    expect(outputSize(4000, 3000, { ...NO_FRAMING, rotate: 90 }, 4000)).toEqual({ w: 3000, h: 4000 });
  });
});
