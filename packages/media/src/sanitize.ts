import sharp, { type Metadata } from "sharp";

/**
 * Normalise an uploaded clinical photo:
 *  - applies the EXIF orientation to the pixels, then drops ALL metadata
 *    (EXIF incl. GPS + camera serial, XMP, IPTC, ICC replaced with sRGB);
 *  - re-encodes to JPEG (or PNG for images with transparency);
 *  - caps the long edge so oversized RAW exports don't blow up storage.
 *
 * sharp writes no metadata unless `.withMetadata()` / `.keepExif()` is called,
 * so re-encoding is the strip. Tests assert the output has no EXIF/XMP/IPTC.
 */

export const ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/tiff"] as const;
export const MAX_LONG_EDGE = 4096;

export interface SanitizedImage {
  bytes: Buffer;
  contentType: "image/jpeg" | "image/png";
  width: number;
  height: number;
  /** Which metadata blocks the original carried (for the audit trail; never their contents). */
  removed: { exif: boolean; gps: boolean; xmp: boolean; iptc: boolean; icc: boolean };
}

export class UnsupportedImageError extends Error {}

function hasGps(exif: Buffer | undefined): boolean {
  // GPS IFD pointer tag 0x8825 appears in either byte order.
  if (!exif) return false;
  return exif.includes(Buffer.from([0x88, 0x25])) || exif.includes(Buffer.from([0x25, 0x88]));
}

export async function sanitizeImage(input: Uint8Array, opts: { maxLongEdge?: number } = {}): Promise<SanitizedImage> {
  let meta: Metadata;
  try {
    meta = await sharp(input, { failOn: "error" }).metadata();
  } catch {
    throw new UnsupportedImageError("This file isn't an image we can read.");
  }
  if (!meta.width || !meta.height) throw new UnsupportedImageError("Image has no dimensions.");
  if ((meta.pages ?? 1) > 1 && meta.format !== "heif") throw new UnsupportedImageError("Animated or multi-page images aren't supported.");

  const removed = {
    exif: Boolean(meta.exif),
    gps: hasGps(meta.exif),
    xmp: Boolean(meta.xmp),
    iptc: Boolean(meta.iptc),
    icc: Boolean(meta.icc),
  };

  const max = opts.maxLongEdge ?? MAX_LONG_EDGE;
  const pipeline = sharp(input, { failOn: "error" })
    .rotate() // bake EXIF orientation into pixels before metadata is dropped
    .resize({ width: max, height: max, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb");

  const transparent = meta.hasAlpha && meta.format === "png";
  const { data, info } = transparent
    ? await pipeline.png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true })
    : await pipeline.flatten({ background: "#ffffff" }).jpeg({ quality: 90, mozjpeg: true }).toBuffer({ resolveWithObject: true });

  // Second, independent check: nothing identifying may survive into storage.
  await assertNoMetadata(data);
  return { bytes: data, contentType: transparent ? "image/png" : "image/jpeg", width: info.width, height: info.height, removed };
}

export class MetadataSurvivedError extends Error {
  constructor() {
    super("Metadata survived sanitisation; the file was rejected");
    this.name = "MetadataSurvivedError";
  }
}

/** Assert an encoded image has no EXIF/XMP/IPTC blocks (used by tests and as a runtime guard). */
export async function assertNoMetadata(bytes: Uint8Array): Promise<void> {
  const m = await sharp(bytes).metadata();
  if (m.exif || m.xmp || m.iptc) throw new MetadataSurvivedError();
}
