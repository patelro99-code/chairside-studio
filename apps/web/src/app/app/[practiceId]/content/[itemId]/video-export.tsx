"use client";

import { useState } from "react";

/**
 * Renders Reels (1080×1920) and waiting-room TV loops (1920×1080) in the
 * browser: each frame's SVG is drawn to a canvas with a gentle Ken Burns zoom
 * and cross-fade, captured with MediaRecorder. MP4 where the browser supports
 * it (Safari, recent Chrome), otherwise WebM. No server video stack needed;
 * a server renderer (e.g. Remotion Lambda) can replace this behind the same button.
 */
export function VideoExport({ frameUrls, seconds, format, filename }: { frameUrls: string[]; seconds: number[]; format: string; filename: string }) {
  const [status, setStatus] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [ext, setExt] = useState("mp4");
  const W = format === "tv_video" ? 1920 : 1080;
  const H = format === "tv_video" ? 1080 : 1920;

  async function render() {
    setUrl(null);
    setStatus("Loading frames…");
    const imgs = await Promise.all(
      frameUrls.map(
        (src) =>
          new Promise<HTMLImageElement>((resolve, reject) => {
            const i = new Image();
            i.onload = () => resolve(i);
            i.onerror = reject;
            i.src = src;
          }),
      ),
    );
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d")!;
    const mime = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) {
      setStatus("This browser can't record video. Try Chrome or Safari.");
      return;
    }
    setExt(mime.startsWith("video/mp4") ? "mp4" : "webm");
    const stream = canvas.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise<void>((r) => (rec.onstop = () => r()));
    rec.start(250);

    const fade = 0.6;
    const total = seconds.reduce((a, b) => a + b, 0);
    const start = performance.now();
    await new Promise<void>((resolve) => {
      const draw = () => {
        const t = (performance.now() - start) / 1000;
        if (t >= total) return resolve();
        let acc = 0;
        let idx = 0;
        while (idx < seconds.length - 1 && t >= acc + seconds[idx]) acc += seconds[idx++];
        const local = t - acc;
        const paint = (i: number, alpha: number, progress: number) => {
          const z = 1 + 0.04 * progress;
          ctx.globalAlpha = alpha;
          ctx.drawImage(imgs[i], (W - W * z) / 2, (H - H * z) / 2, W * z, H * z);
        };
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, W, H);
        paint(idx, 1, local / seconds[idx]);
        const remaining = seconds[idx] - local;
        if (remaining < fade && idx < imgs.length - 1) paint(idx + 1, 1 - remaining / fade, 0);
        setStatus(`Recording… ${Math.ceil(total - t)}s`);
        requestAnimationFrame(draw);
      };
      requestAnimationFrame(draw);
    });
    rec.stop();
    await done;
    setUrl(URL.createObjectURL(new Blob(chunks, { type: mime.split(";")[0] })));
    setStatus(null);
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-stone-200 bg-white p-4 text-sm">
      <button onClick={render} disabled={Boolean(status)} className="rounded-md bg-stone-900 px-4 py-2 text-white disabled:opacity-60">
        {format === "tv_video" ? "Render 16:9 TV video" : "Render 9:16 Reel"}
      </button>
      <span className="text-stone-600">{status ?? `${seconds.reduce((a, b) => a + b, 0)} seconds, ${frameUrls.length} scenes`}</span>
      {url && (
        <a href={url} download={`${filename}.${ext}`} className="text-brand underline">
          Download {ext.toUpperCase()}
        </a>
      )}
    </div>
  );
}
