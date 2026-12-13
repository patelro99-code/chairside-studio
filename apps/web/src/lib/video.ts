import "server-only";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processVideo, VideoError } from "@chairside/media";
import { ingestImage } from "@/lib/media/process";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Video uses an ffmpeg binary provided by the deployment (FFMPEG_PATH). Without one, video jobs
 * stay parked at "new" with deferred_reason = video_pipeline and are picked up once it's set.
 */
export function ffmpegPath(): string | null {
  const p = process.env.FFMPEG_PATH?.trim();
  return p && existsSync(p) ? p : null;
}

export interface VideoOutcome {
  videoId: string;
  posterAssetId: string;
  durationS: number | null;
}

/** Download → strip → baseline + 9:16 cut + poster, all new files in the private video bucket. */
export async function processVideoFile(p: { practiceId: string; jobId: string; userId: string; source: "dropbox" | "google_drive" | "onedrive"; remoteRef: string; bytes: Uint8Array }): Promise<VideoOutcome> {
  const bin = ffmpegPath();
  if (!bin) throw new VideoError("Video processing isn't set up yet.");
  const db = createAdminClient();
  const dir = await mkdtemp(join(tmpdir(), "chairside-video-"));
  const { data: row, error } = await db.from("media_videos").upsert({ practice_id: p.practiceId, job_id: p.jobId, status: "processing", error: null }, { onConflict: "job_id" }).select("id").single();
  if (error) throw new Error(error.message);
  try {
    const input = join(dir, "in");
    await writeFile(/* turbopackIgnore: true */ input, p.bytes);
    const out = { baseline: join(dir, "baseline.mp4"), vertical: join(dir, "vertical.mp4"), poster: join(dir, "poster.jpg") };
    const probe = await processVideo(bin, input, out);
    const base = `${p.practiceId}/${row.id}`;
    for (const [file, path, type] of [
      [out.baseline, `${base}/baseline.mp4`, "video/mp4"],
      [out.vertical, `${base}/vertical-9x16.mp4`, "video/mp4"],
    ] as const) {
      const up = await db.storage.from("clinical-video").upload(path, await readFile(/* turbopackIgnore: true */ file), { contentType: type, upsert: true });
      if (up.error) throw new Error(up.error.message);
    }
    // The poster joins the photo library like any other image (scrubbed again on the way in).
    const poster = await ingestImage({ practiceId: p.practiceId, userId: p.userId, bytes: await readFile(/* turbopackIgnore: true */ out.poster), source: p.source, kind: "smile", sourceRef: `${p.remoteRef}#poster`, title: "Video frame" });
    await db
      .from("media_videos")
      .update({
        baseline_path: `${base}/baseline.mp4`,
        vertical_path: `${base}/vertical-9x16.mp4`,
        poster_asset_id: poster.assetId,
        duration_s: probe.durationS,
        width: probe.width,
        height: probe.height,
        bytes: (await stat(/* turbopackIgnore: true */ out.baseline)).size,
        status: "ready",
      })
      .eq("id", row.id);
    return { videoId: row.id, posterAssetId: poster.assetId, durationS: probe.durationS };
  } catch (err) {
    await db.from("media_videos").update({ status: "failed", error: (err as Error).message.slice(0, 300) }).eq("id", row.id);
    throw err;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
