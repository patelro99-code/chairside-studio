import exifReader from "exif-reader";
import sharp from "sharp";

/**
 * The only two facts we keep from a photo's metadata, read BEFORE it is stripped:
 *  - when it was taken (to pair before/after shots taken weeks or months apart),
 *  - the camera make (to choose mobile vs DSLR polish presets).
 * Nothing else (GPS, serial numbers, owner names, software) is ever read out.
 */
export interface CaptureInfo {
  takenAt: string | null;
  cameraMake: string | null;
}

const MIN_YEAR = 2000;

export async function readCaptureInfo(bytes: Uint8Array): Promise<CaptureInfo> {
  try {
    const meta = await sharp(bytes).metadata();
    if (!meta.exif) return { takenAt: null, cameraMake: null };
    const exif = exifReader(meta.exif) as { Image?: { Make?: unknown; DateTime?: unknown }; Photo?: { DateTimeOriginal?: unknown } };
    const when = exif.Photo?.DateTimeOriginal ?? exif.Image?.DateTime;
    const date = when instanceof Date ? when : null;
    const valid = date && !Number.isNaN(date.getTime()) && date.getUTCFullYear() >= MIN_YEAR && date.getTime() <= Date.now() + 86_400_000;
    const make = typeof exif.Image?.Make === "string" ? exif.Image.Make.replace(/\0/g, "").trim().slice(0, 40) : null;
    return { takenAt: valid ? date!.toISOString() : null, cameraMake: make || null };
  } catch {
    return { takenAt: null, cameraMake: null };
  }
}
