import "server-only";
import sharp from "sharp";
import type { WeightedColor } from "@chairside/brand";

/**
 * Dominant colours of a logo (PNG, JPEG, WebP or SVG). Transparent, near-white
 * and near-black pixels are ignored so the brand colours stand out.
 */
export async function logoPalette(bytes: Uint8Array, maxColors = 5): Promise<WeightedColor[]> {
  const { data, info } = await sharp(Buffer.from(bytes), { density: 72, limitInputPixels: 40_000_000 })
    .resize(64, 64, { fit: "inside" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const buckets = new Map<string, { r: number; g: number; b: number; n: number }>();
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 128) continue;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (min > 235 || max < 25) continue; // white / black background
    const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.n += 1;
    buckets.set(key, bucket);
  }

  const total = [...buckets.values()].reduce((s, b) => s + b.n, 0) || 1;
  return [...buckets.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, maxColors)
    .map((b) => {
      const hex = `#${[b.r / b.n, b.g / b.n, b.b / b.n].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
      return { hex, weight: Math.round((b.n / total) * 40), sources: ["logo-pixels"] };
    });
}
