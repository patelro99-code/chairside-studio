import sharp, { type OverlayOptions } from "sharp";

/**
 * Non-destructive edit recipe for a clinical photo. Coordinates are fractions
 * (0–1) of the sanitised image, so the recipe survives re-renders at any size.
 */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EditRecipe {
  crop?: Rect | null;
  /** Areas to cover (eyes, tattoos, jewellery, name badges, charts in shot). */
  redactions?: Array<Rect & { style: "block" | "blur" }>;
  /** Rotation in 90° steps applied before the crop. */
  rotate?: 0 | 90 | 180 | 270;
  /** Mirror (intraoral mirror shots are reversed). */
  flip?: boolean;
}

export const CROP_PRESETS = {
  free: null,
  square: 1,
  portrait_4x5: 4 / 5,
  story_9x16: 9 / 16,
  landscape_16x9: 16 / 9,
  occlusal_4x3: 4 / 3,
} as const;

const clamp = (v: number) => Math.min(1, Math.max(0, v));

export function normaliseRect(r: Rect): Rect {
  const x = clamp(r.x);
  const y = clamp(r.y);
  return { x, y, w: clamp(Math.min(r.w, 1 - x)), h: clamp(Math.min(r.h, 1 - y)) };
}

export function validateRecipe(input: unknown): EditRecipe {
  const r = (input ?? {}) as EditRecipe;
  const out: EditRecipe = {};
  const isRect = (v: unknown): v is Rect =>
    !!v && typeof v === "object" && ["x", "y", "w", "h"].every((k) => typeof (v as Record<string, unknown>)[k] === "number" && Number.isFinite((v as Record<string, number>)[k]));
  if (r.crop && isRect(r.crop)) {
    const c = normaliseRect(r.crop);
    if (c.w >= 0.05 && c.h >= 0.05) out.crop = c;
  }
  if (Array.isArray(r.redactions)) {
    out.redactions = r.redactions
      .filter(isRect)
      .slice(0, 40)
      .map((x) => ({ ...normaliseRect(x), style: x.style === "blur" ? "blur" : "block" }))
      .filter((x) => x.w > 0 && x.h > 0) as EditRecipe["redactions"];
  }
  if ([0, 90, 180, 270].includes(r.rotate as number)) out.rotate = r.rotate;
  if (r.flip === true) out.flip = true;
  return out;
}

const px = (frac: number, total: number) => Math.round(frac * total);

/**
 * Render a recipe. Redactions are burned in BEFORE cropping, in source
 * coordinates, so a crop can never reveal a redacted area's original pixels.
 * Blur redactions use a heavy pixelate+blur (irreversible at output size).
 */
export async function applyRecipe(input: Uint8Array, recipe: EditRecipe): Promise<{ bytes: Buffer; width: number; height: number }> {
  let img = sharp(input).rotate(recipe.rotate ?? 0);
  if (recipe.flip) img = img.flop();
  let base = await img.toBuffer({ resolveWithObject: true });
  const W = base.info.width;
  const H = base.info.height;

  if (recipe.redactions?.length) {
    const overlays: OverlayOptions[] = [];
    for (const r of recipe.redactions) {
      const left = px(r.x, W);
      const top = px(r.y, H);
      const width = Math.max(1, Math.min(px(r.w, W), W - left));
      const height = Math.max(1, Math.min(px(r.h, H), H - top));
      if (r.style === "blur") {
        const tile = await sharp(base.data)
          .extract({ left, top, width, height })
          .resize(Math.max(1, Math.round(width / 24)), Math.max(1, Math.round(height / 24)), { kernel: "nearest" })
          .resize(width, height, { kernel: "nearest" })
          .blur(Math.max(2, Math.min(width, height) / 12))
          .toBuffer();
        overlays.push({ input: tile, left, top });
      } else {
        overlays.push({
          input: { create: { width, height, channels: 3, background: { r: 0, g: 0, b: 0 } } },
          left,
          top,
        });
      }
    }
    base = await sharp(base.data).composite(overlays).toBuffer({ resolveWithObject: true });
  }

  let out = sharp(base.data);
  if (recipe.crop) {
    const left = px(recipe.crop.x, W);
    const top = px(recipe.crop.y, H);
    out = out.extract({
      left,
      top,
      width: Math.max(1, Math.min(px(recipe.crop.w, W), W - left)),
      height: Math.max(1, Math.min(px(recipe.crop.h, H), H - top)),
    });
  }
  const { data, info } = await out.jpeg({ quality: 90, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height };
}

/** Small preview (no metadata) for grids. */
export async function thumbnail(input: Uint8Array, size = 480): Promise<Buffer> {
  return sharp(input).resize(size, size, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
}
