import { spawn } from "node:child_process";

/**
 * Short clinical/marketing clips through ffmpeg. The ffmpeg binary is configured by the deployment
 * (FFMPEG_PATH); without it, video stays queued rather than half-processed.
 *
 * Outputs (all new files, metadata stripped with -map_metadata -1, chapters dropped):
 *   baseline   original frames remuxed/re-encoded, audio REMOVED (voices identify patients)
 *   vertical   1080x1920 9:16 motion cut for Reels/Stories/Shorts, gentle global levels only
 *   poster     one JPEG frame for previews
 * Like photos: no beauty filters, no local edits, no generated frames.
 */

export const MAX_VIDEO_SECONDS = 120;
export const VERTICAL = { width: 1080, height: 1920 } as const;

export interface VideoProbe {
  durationS: number | null;
  width: number | null;
  height: number | null;
  rotation: number;
  hasAudio: boolean;
}

/** Parse `ffmpeg -i` stderr (no ffprobe needed). Pure and unit-tested. */
export function parseProbe(stderr: string): VideoProbe {
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const v = /Stream #[^\n]*Video:[^\n]*?\b(\d{2,5})x(\d{2,5})\b/.exec(stderr);
  const rot = /rotate\s*:\s*(-?\d+)/.exec(stderr) ?? /displaymatrix: rotation of (-?[\d.]+) degrees/.exec(stderr);
  return {
    durationS: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null,
    width: v ? Number(v[1]) : null,
    height: v ? Number(v[2]) : null,
    rotation: rot ? ((Math.round(Number(rot[1])) % 360) + 360) % 360 : 0,
    hasAudio: /Stream #[^\n]*Audio:/.test(stderr),
  };
}

const STRIP = ["-map_metadata", "-1", "-map_chapters", "-1", "-fflags", "+bitexact", "-flags:v", "+bitexact"];

/** ffmpeg arguments for each output. Pure and unit-tested. */
export function videoArgs(kind: "baseline" | "vertical" | "poster", input: string, output: string, opts: { locked?: boolean; seconds?: number } = {}): string[] {
  const head = ["-hide_banner", "-loglevel", "error", "-y", "-i", input];
  const limit = ["-t", String(Math.min(opts.seconds ?? MAX_VIDEO_SECONDS, MAX_VIDEO_SECONDS))];
  if (kind === "poster") {
    return [...head, "-ss", "0.5", "-frames:v", "1", "-vf", "scale=1080:-2", ...STRIP, "-q:v", "3", output];
  }
  const h264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an"];
  if (kind === "baseline") {
    return [...head, ...limit, "-map", "0:v:0", ...STRIP, ...h264, output];
  }
  // Fill 9:16: scale to cover, centre crop. Unlocked clips get a gentle global levels pass.
  const fill = `scale=${VERTICAL.width}:${VERTICAL.height}:force_original_aspect_ratio=increase,crop=${VERTICAL.width}:${VERTICAL.height}`;
  const tone = opts.locked ? "" : ",eq=contrast=1.04:saturation=1.03:gamma=1.02";
  return [...head, ...limit, "-map", "0:v:0", "-vf", `${fill}${tone},setsar=1`, "-r", "30", ...STRIP, ...h264, output];
}

export function runFfmpeg(ffmpegPath: string, args: string[], timeoutMs = 240_000): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    p.stderr.on("data", (d: Buffer) => {
      if (stderr.length < 64_000) stderr += d.toString();
    });
    const t = setTimeout(() => {
      p.kill("SIGKILL");
      reject(new Error("Video processing timed out."));
    }, timeoutMs);
    p.on("error", (e) => {
      clearTimeout(t);
      reject(e);
    });
    p.on("close", (code) => {
      clearTimeout(t);
      resolve({ code: code ?? 1, stderr });
    });
  });
}

export async function probeVideo(ffmpegPath: string, input: string): Promise<VideoProbe> {
  // `ffmpeg -i` with no output exits 1 but prints the stream info we need.
  const { stderr } = await runFfmpeg(ffmpegPath, ["-hide_banner", "-i", input], 30_000);
  return parseProbe(stderr);
}

export class VideoError extends Error {}

export async function processVideo(ffmpegPath: string, input: string, out: { baseline: string; vertical: string; poster: string }, opts: { locked?: boolean } = {}) {
  const probe = await probeVideo(ffmpegPath, input);
  if (!probe.width || !probe.height) throw new VideoError("This file isn't a video we can read.");
  if (probe.durationS !== null && probe.durationS > MAX_VIDEO_SECONDS + 1) throw new VideoError(`Clips over ${MAX_VIDEO_SECONDS / 60} minutes aren't supported yet.`);
  for (const [kind, path] of [["baseline", out.baseline], ["vertical", out.vertical], ["poster", out.poster]] as const) {
    const r = await runFfmpeg(ffmpegPath, videoArgs(kind, input, path, { locked: opts.locked }));
    if (r.code !== 0) throw new VideoError(`Video ${kind} step failed: ${r.stderr.split("\n").filter(Boolean).at(-1)?.slice(0, 200) ?? "unknown error"}`);
  }
  return probe;
}
