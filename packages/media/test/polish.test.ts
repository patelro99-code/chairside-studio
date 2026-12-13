import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  assertNoMetadata,
  centreCrop,
  computeCorrection,
  MAX_CHANNEL_GAIN,
  MAX_VIDEO_SECONDS,
  parseProbe,
  polishPhoto,
  processVideo,
  readCaptureInfo,
  videoArgs,
} from "../src/index";

const solid = (r: number, g: number, b: number, w = 400, h = 300) => sharp({ create: { width: w, height: h, channels: 3, background: { r, g, b } } }).jpeg().toBuffer();
const means = async (buf: Buffer) => (await sharp(buf).stats()).channels.slice(0, 3).map((c) => c.mean);

describe("capture info (read before stripping)", () => {
  it("returns only capture time and camera make", async () => {
    const withExif = await sharp(await solid(120, 120, 120))
      .withExif({ IFD0: { Make: "Apple", Model: "iPhone 16", Artist: "Dr Example" }, IFD2: { DateTimeOriginal: "2026:03:14 10:20:30" }, IFD3: { GPSLatitudeRef: "N" } })
      .jpeg()
      .toBuffer();
    const info = await readCaptureInfo(withExif);
    expect(info.cameraMake).toBe("Apple");
    expect(info.takenAt?.startsWith("2026-03-14")).toBe(true);
    expect(Object.keys(info).sort()).toEqual(["cameraMake", "takenAt"]);
  });

  it("is null-safe for images without metadata or with nonsense dates", async () => {
    expect(await readCaptureInfo(await solid(1, 2, 3))).toEqual({ takenAt: null, cameraMake: null });
    const old = await sharp(await solid(1, 2, 3)).withExif({ IFD2: { DateTimeOriginal: "1970:01:01 00:00:00" } }).jpeg().toBuffer();
    expect((await readCaptureInfo(old)).takenAt).toBeNull();
    expect(await readCaptureInfo(new Uint8Array([1, 2, 3]))).toEqual({ takenAt: null, cameraMake: null });
  });
});

describe("photo polish", () => {
  it("computes capped grey-world white balance and exposure", () => {
    const c = computeCorrection([100, 100, 160]);
    expect(c.gains[2]).toBeLessThan(1);
    expect(c.gains[0]).toBeGreaterThan(1);
    expect(Math.max(...c.gains)).toBeLessThanOrEqual(1 + MAX_CHANNEL_GAIN);
    expect(Math.min(...c.gains)).toBeGreaterThanOrEqual(1 - MAX_CHANNEL_GAIN);
    expect(computeCorrection([20, 20, 20], "mobile").exposure).toBeLessThanOrEqual(1.15);
    expect(computeCorrection([20, 20, 20], "dslr").exposure).toBeLessThanOrEqual(1.25);
    expect(computeCorrection([118, 118, 118]).gains).toEqual([1, 1, 1]);
  });

  it("computes centred crops for each aspect", () => {
    expect(centreCrop(4000, 3000, "square")).toEqual({ left: 500, top: 0, width: 3000, height: 3000 });
    expect(centreCrop(3000, 4000, "story_9x16")).toEqual({ left: 375, top: 0, width: 2250, height: 4000 });
    expect(centreCrop(4000, 3000, "original")).toBeNull();
    expect(centreCrop(1000, 1000, "square")).toBeNull();
  });

  it("corrects a colour cast on unlocked photos and writes a new metadata-free file", async () => {
    const blue = await sharp(await solid(100, 110, 150)).withExif({ IFD0: { Make: "Canon" } }).jpeg().toBuffer();
    const r = await polishPhoto(blue, { locked: false, captureSource: "dslr" });
    const [rm, , bm] = await means(r.bytes);
    expect(bm - rm).toBeLessThan(150 - 100);
    await assertNoMetadata(r.bytes);
    expect(r.recipe.locked).toBe(false);
  });

  it("never changes the tones of a locked clinical photo: framing and border only", async () => {
    const input = await solid(100, 110, 150, 800, 600);
    const r = await polishPhoto(input, { locked: true, aspect: "square", border: 0.05 });
    expect(r.recipe.gains).toEqual([1, 1, 1]);
    expect(r.recipe.exposure).toBe(1);
    expect(r.recipe.crop).toEqual({ left: 100, top: 0, width: 600, height: 600 });
    // Centre of the output (the photo, not the border) keeps the original colour within JPEG noise.
    const centre = await sharp(r.bytes).extract({ left: 300, top: 300, width: 60, height: 60 }).toBuffer();
    const [cr, cg, cb] = await means(centre);
    expect(Math.abs(cr - 100)).toBeLessThan(4);
    expect(Math.abs(cg - 110)).toBeLessThan(4);
    expect(Math.abs(cb - 150)).toBeLessThan(4);
    expect(r.width).toBe(r.height);
    await assertNoMetadata(r.bytes);
  });
});

describe("video", () => {
  it("parses ffmpeg stream info", () => {
    const err = `Input #0, mov,mp4
  Duration: 00:00:12.48, start: 0.000000, bitrate: 1200 kb/s
    Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 1920x1080, 30 fps
      side data:
        displaymatrix: rotation of -90.00 degrees
    Stream #0:1[0x2](und): Audio: aac (LC), 48000 Hz, stereo`;
    expect(parseProbe(err)).toEqual({ durationS: 12.48, width: 1920, height: 1080, rotation: 270, hasAudio: true });
    expect(parseProbe("garbage")).toEqual({ durationS: null, width: null, height: null, rotation: 0, hasAudio: false });
  });

  it("always strips metadata and audio, caps length, and only tones unlocked clips", () => {
    for (const kind of ["baseline", "vertical", "poster"] as const) {
      const a = videoArgs(kind, "in.mov", "out");
      expect(a.join(" ")).toContain("-map_metadata -1");
      expect(a.join(" ")).toContain("-map_chapters -1");
    }
    const v = videoArgs("vertical", "in", "out").join(" ");
    expect(v).toContain("-an");
    expect(v).toContain(`-t ${MAX_VIDEO_SECONDS}`);
    expect(v).toContain("1080:1920");
    expect(v).toContain("eq=");
    expect(videoArgs("vertical", "in", "out", { locked: true }).join(" ")).not.toContain("eq=");
    expect(videoArgs("baseline", "in", "out").join(" ")).toContain("-an");
  });

  const ffmpeg = process.env.FFMPEG_PATH ?? "/usr/local/bin/ffmpeg";
  it.skipIf(!existsSync(ffmpeg))("produces a metadata-free, silent 9:16 cut and a poster", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vid-"));
    const src = join(dir, "in.mov");
    execFileSync(ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2", "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-metadata", "title=Patient Jane Doe", "-metadata", "location=+51.5074-000.1278/", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest", src,
    ]);
    const out = { baseline: join(dir, "b.mp4"), vertical: join(dir, "v.mp4"), poster: join(dir, "p.jpg") };
    const probe = await processVideo(ffmpeg, src, out);
    expect(probe).toMatchObject({ width: 640, height: 360, hasAudio: true });
    for (const p of [out.baseline, out.vertical]) {
      let info = "";
      try {
        execFileSync(ffmpeg, ["-hide_banner", "-i", p], { stdio: "pipe" });
      } catch (e) {
        info = String((e as { stderr: Buffer }).stderr);
      }
      expect(info).not.toMatch(/Jane Doe|location/i);
      expect(info).not.toMatch(/Audio:/);
      if (p === out.vertical) expect(info).toMatch(/1080x1920/);
    }
    expect(statSync(out.poster).size).toBeGreaterThan(1000);
    await assertNoMetadata(readFileSync(out.poster));
  }, 60_000);
});
