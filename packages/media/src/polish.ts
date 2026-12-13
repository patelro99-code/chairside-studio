import sharp from "sharp";
import { assertNoMetadata } from "./sanitize";

/**
 * Studio polish for mobile and DSLR photos, producing a NEW derivative (the scrubbed baseline is
 * never modified). Deliberately deterministic and global:
 *
 *   - white balance: grey-world channel gains, capped so tooth shade can't be pushed far,
 *   - exposure: one gamma-free linear gain towards a target mean, capped,
 *   - framing: centre/attention crop to the output aspect, then resize,
 *   - presentation: optional clean border on a neutral mount.
 *
 * Nothing local: no smoothing, healing, sharpening of selected regions, whitening, background
 * replacement or generated pixels. That is what keeps clinical truth intact.
 *
 * Clinical before/after photos are LOCKED: they get framing + border only, no tonal change at all,
 * so a before and an after can never be corrected differently from each other.
 */

export type Aspect = "original" | "square" | "portrait_4x5" | "story_9x16" | "landscape_16x9";
const RATIO: Record<Exclude<Aspect, "original">, number> = { square: 1, portrait_4x5: 4 / 5, story_9x16: 9 / 16, landscape_16x9: 16 / 9 };

export interface PolishOptions {
  /** Clinical before/after photo: framing only. */
  locked: boolean;
  aspect?: Aspect;
  /** Long edge of the output. */
  size?: number;
  /** Neutral mount around the photo, as a fraction of the long edge (0 = none). */
  border?: number;
  borderColour?: string;
  captureSource?: "mobile" | "dslr" | "unknown";
}

export interface PolishRecipe {
  version: 1;
  locked: boolean;
  aspect: Aspect;
  gains: [number, number, number];
  exposure: number;
  crop: { left: number; top: number; width: number; height: number } | null;
  border: number;
}

export interface PolishResult {
  bytes: Buffer;
  width: number;
  height: number;
  recipe: PolishRecipe;
}

// Caps keep corrections gentle. Mobile auto-exposure is usually closer; DSLR flash shots vary more.
export const MAX_CHANNEL_GAIN = 0.12;
export const MAX_EXPOSURE_GAIN = { mobile: 0.15, dslr: 0.25, unknown: 0.18 } as const;
const TARGET_MEAN = 118;

const clampGain = (g: number, cap: number) => Math.min(1 + cap, Math.max(1 - cap, g));

/** Grey-world gains and exposure gain from image statistics. Pure and unit-tested. */
export function computeCorrection(means: [number, number, number], captureSource: PolishOptions["captureSource"] = "unknown") {
  const [r, g, b] = means.map((m) => Math.max(1, m)) as [number, number, number];
  const grey = (r + g + b) / 3;
  const gains: [number, number, number] = [clampGain(grey / r, MAX_CHANNEL_GAIN), clampGain(grey / g, MAX_CHANNEL_GAIN), clampGain(grey / b, MAX_CHANNEL_GAIN)];
  const luma = 0.2126 * r * gains[0] + 0.7152 * g * gains[1] + 0.0722 * b * gains[2];
  const cap = MAX_EXPOSURE_GAIN[captureSource ?? "unknown"];
  const exposure = clampGain(TARGET_MEAN / luma, cap);
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return { gains: gains.map(round) as [number, number, number], exposure: round(exposure) };
}

/** Largest centred crop of the given aspect ratio. Pure and unit-tested. */
export function centreCrop(width: number, height: number, aspect: Aspect) {
  if (aspect === "original") return null;
  const target = RATIO[aspect];
  const current = width / height;
  if (Math.abs(current - target) < 0.005) return null;
  if (current > target) {
    const w = Math.round(height * target);
    return { left: Math.round((width - w) / 2), top: 0, width: w, height };
  }
  const h = Math.round(width / target);
  return { left: 0, top: Math.round((height - h) / 2), width, height: h };
}

export async function polishPhoto(input: Uint8Array, o: PolishOptions): Promise<PolishResult> {
  const aspect = o.aspect ?? "original";
  const size = o.size ?? 2048;
  const meta = await sharp(input).metadata();
  if (!meta.width || !meta.height) throw new Error("Not an image");
  const crop = centreCrop(meta.width, meta.height, aspect);

  let gains: [number, number, number] = [1, 1, 1];
  let exposure = 1;
  if (!o.locked) {
    const stats = await sharp(input).removeAlpha().stats();
    ({ gains, exposure } = computeCorrection([stats.channels[0].mean, stats.channels[1].mean, stats.channels[2].mean], o.captureSource));
  }

  let img = sharp(input).removeAlpha().toColourspace("srgb");
  if (crop) img = img.extract(crop);
  img = img.resize({ width: size, height: size, fit: "inside", withoutEnlargement: true });
  if (!o.locked && (gains.some((g) => g !== 1) || exposure !== 1)) {
    // One linear multiply per channel = white balance x exposure. Same operation on every pixel.
    img = img.linear(gains.map((g) => g * exposure), [0, 0, 0]);
  }
  const border = Math.max(0, Math.min(0.12, o.border ?? 0));
  let out = await img.jpeg({ quality: 90, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  if (border > 0) {
    const px = Math.round(Math.max(out.info.width, out.info.height) * border);
    out = await sharp(out.data)
      .extend({ top: px, bottom: px, left: px, right: px, background: o.borderColour ?? "#F7F7F5" })
      .jpeg({ quality: 90, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
  }
  await assertNoMetadata(out.data);
  return { bytes: out.data, width: out.info.width, height: out.info.height, recipe: { version: 1, locked: o.locked, aspect, gains, exposure, crop, border } };
}
