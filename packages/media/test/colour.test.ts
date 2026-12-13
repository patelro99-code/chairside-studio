import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { assertNoMetadata, MetadataSurvivedError, sanitizeImage } from "../src/index";

const px = async (bytes: Uint8Array) => {
  const { data } = await sharp(bytes).resize(1, 1).raw().toBuffer({ resolveWithObject: true });
  return [...data.subarray(0, 3)];
};

describe("colour accuracy and metadata double-check", () => {
  it("converts Display-P3 photos to sRGB before the profile is dropped (shade stays true)", async () => {
    // An sRGB shade written into a Display-P3 file (sharp converts on write, so the stored numbers are P3).
    const p3 = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 120, b: 80 } } }).withIccProfile("p3").jpeg({ quality: 100 }).toBuffer();
    expect((await sharp(p3).metadata()).icc).toBeTruthy();
    const out = await sanitizeImage(p3);
    expect((await sharp(out.bytes).metadata()).icc).toBeFalsy();
    const [r, g, b] = await px(out.bytes);
    // Converted back through the profile, the shade comes out as the original sRGB colour (±3), not the
    // raw P3 numbers (which for this shade differ by ~8-9 per channel).
    expect(Math.abs(r - 200)).toBeLessThanOrEqual(3);
    expect(Math.abs(g - 120)).toBeLessThanOrEqual(3);
    expect(Math.abs(b - 80)).toBeLessThanOrEqual(3);
  });

  it("rejects an image whose metadata survived", async () => {
    const withExif = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#888" } }).jpeg().withExif({ IFD0: { Make: "PhoneCo" } }).toBuffer();
    await expect(assertNoMetadata(withExif)).rejects.toBeInstanceOf(MetadataSurvivedError);
    const clean = await sanitizeImage(withExif);
    await expect(assertNoMetadata(clean.bytes)).resolves.toBeUndefined();
  });
});
