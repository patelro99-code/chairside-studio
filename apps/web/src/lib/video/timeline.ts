/**
 * Motion timeline for Arc's in-browser video engine (pure; unit-tested). A video is a list of
 * shots (rendered design frames or photos) with slow camera motion and crossfades, ending on a branded
 * card that always carries the compliance disclosure.
 */

export type Motion = "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "still";

export interface Shot {
  src: string;
  seconds: number;
  motion: Motion;
}

export interface Layer {
  /** Index into shots, or -1 for the end card. */
  shot: number;
  alpha: number;
  scale: number;
  /** Offset as a fraction of the canvas width/height. */
  dx: number;
  dy: number;
}

export const FADE = 0.45;
export const END_CARD_SECONDS = 3;
const ZOOM = 0.09;
const PAN = 0.045;

export function totalSeconds(shots: Shot[], withEndCard = true): number {
  return shots.reduce((n, s) => n + s.seconds, 0) + (withEndCard ? END_CARD_SECONDS : 0);
}

const ease = (x: number) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);

function camera(motion: Motion, p: number): Omit<Layer, "shot" | "alpha"> {
  const e = ease(Math.min(1, Math.max(0, p)));
  switch (motion) {
    case "zoom_in":
      return { scale: 1 + ZOOM * e, dx: 0, dy: 0 };
    case "zoom_out":
      return { scale: 1 + ZOOM * (1 - e), dx: 0, dy: 0 };
    case "pan_left":
      return { scale: 1 + PAN * 2, dx: PAN * (1 - 2 * e), dy: 0 };
    case "pan_right":
      return { scale: 1 + PAN * 2, dx: -PAN * (1 - 2 * e), dy: 0 };
    default:
      return { scale: 1, dx: 0, dy: 0 };
  }
}

/** What's on screen at time t (seconds): one layer, or two while crossfading. */
export function layersAt(shots: Shot[], t: number, withEndCard = true): Layer[] {
  const segs = [...shots.map((s, i) => ({ i, seconds: s.seconds, motion: s.motion })), ...(withEndCard ? [{ i: -1, seconds: END_CARD_SECONDS, motion: "still" as Motion }] : [])];
  const total = segs.reduce((n, s) => n + s.seconds, 0);
  const time = Math.min(Math.max(0, t), total - 1e-6);
  let start = 0;
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    const end = start + s.seconds;
    if (time < end) {
      const p = (time - start) / s.seconds;
      const cur: Layer = { shot: s.i, alpha: 1, ...camera(s.motion, p) };
      const next = segs[k + 1];
      const intoFade = end - time;
      if (next && intoFade < FADE) {
        const a = 1 - intoFade / FADE;
        return [cur, { shot: next.i, alpha: a, ...camera(next.motion, 0) }];
      }
      return [cur];
    }
    start = end;
  }
  return [{ shot: -1, alpha: 1, scale: 1, dx: 0, dy: 0 }];
}

/** Alternate motions so consecutive shots never move the same way. */
export function autoShots(srcs: string[], seconds = 3.2): Shot[] {
  const cycle: Motion[] = ["zoom_in", "pan_left", "zoom_out", "pan_right"];
  return srcs.map((src, i) => ({ src, seconds, motion: cycle[i % cycle.length] }));
}

/** Best recording format this browser supports: MP4 with AAC sound first (accepted everywhere), then MP4, then WebM. */
export function pickMimeType(isSupported: (t: string) => boolean): { mime: string; ext: "mp4" | "webm" } | null {
  for (const mime of ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4;codecs=avc1.42E01E", "video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]) {
    if (isSupported(mime)) return { mime, ext: mime.startsWith("video/mp4") ? "mp4" : "webm" };
  }
  return null;
}

/** Cover-fit a source of size (sw, sh) into (w, h) with camera scale and offset. */
export function coverRect(sw: number, sh: number, w: number, h: number, l: Pick<Layer, "scale" | "dx" | "dy">) {
  const base = Math.max(w / sw, h / sh) * l.scale;
  const dw = sw * base;
  const dh = sh * base;
  return { x: (w - dw) / 2 + l.dx * w, y: (h - dh) / 2 + l.dy * h, w: dw, h: dh };
}

/* ---------- Testimonial videos ---------- */

export type Layout = "portrait" | "square" | "landscape";
export const LAYOUT_SIZE: Record<Layout, { w: number; h: number; label: string }> = {
  portrait: { w: 1080, h: 1920, label: "Reel / Story 9:16" },
  square: { w: 1080, h: 1080, label: "Feed post 1:1" },
  landscape: { w: 1920, h: 1080, label: "Waiting-room TV 16:9" },
};

export const INTRO_SECONDS = 2.2;
export const OUTRO_SECONDS = 3.5;
export const NAME_SECONDS = 4.5;

export type Phase =
  | { kind: "intro"; p: number }
  | { kind: "clip"; clipTime: number; p: number; showName: number; showQuote: number }
  | { kind: "outro"; p: number };

/** Where we are at output time t for a clip trimmed to [start, end]. Overlay values are 0..1 opacities. */
export function testimonialPhase(t: number, start: number, end: number, quoteFrom = 0.45): Phase {
  const clip = Math.max(0.1, end - start);
  if (t < INTRO_SECONDS) return { kind: "intro", p: t / INTRO_SECONDS };
  const ct = t - INTRO_SECONDS;
  if (ct < clip) {
    const fade = (x: number) => Math.min(1, Math.max(0, x / 0.4));
    const showName = Math.min(fade(ct - 0.3), fade(NAME_SECONDS - ct));
    const qStart = clip * quoteFrom;
    const showQuote = clip > 6 ? Math.min(fade(ct - qStart), fade(clip - 0.3 - ct)) : 0;
    return { kind: "clip", clipTime: start + ct, p: ct / clip, showName, showQuote };
  }
  return { kind: "outro", p: Math.min(1, (ct - clip) / OUTRO_SECONDS) };
}

export const testimonialSeconds = (start: number, end: number) => INTRO_SECONDS + Math.max(0.1, end - start) + OUTRO_SECONDS;

export function channelForLayout(layout: Layout): "social" | "in_practice" {
  return layout === "landscape" ? "in_practice" : "social";
}

/** Greedy word wrap with a caller-supplied measurer (canvas measureText in the browser). */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number, maxLines = 4): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (measure(next) <= maxWidth || !line) line = next;
    else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1].replace(/[\s,.;:!?]+$/, "")}…`;
    return kept;
  }
  return lines;
}

/* ---------- Multi-clip sequences and captions ---------- */

export interface ClipSpan {
  start: number;
  end: number;
}

export type SeqPhase =
  | { kind: "intro"; p: number }
  | { kind: "clip"; index: number; clipTime: number; p: number; showName: number; showQuote: number; outStart: number }
  | { kind: "outro"; p: number };

const len = (c: ClipSpan) => Math.max(0.1, c.end - c.start);
export const sequenceClipSeconds = (clips: ClipSpan[]) => clips.reduce((n, c) => n + len(c), 0);
export const sequenceSeconds = (clips: ClipSpan[]) => INTRO_SECONDS + sequenceClipSeconds(clips) + OUTRO_SECONDS;

/** Where we are at output time t across several trimmed clips played back to back. */
export function sequencePhase(t: number, clips: ClipSpan[], quoteFrom = 0.45): SeqPhase {
  if (t < INTRO_SECONDS) return { kind: "intro", p: t / INTRO_SECONDS };
  const total = sequenceClipSeconds(clips);
  const ct = t - INTRO_SECONDS;
  if (ct >= total || !clips.length) return { kind: "outro", p: Math.min(1, Math.max(0, ct - total) / OUTRO_SECONDS) };
  const fade = (x: number) => Math.min(1, Math.max(0, x / 0.4));
  const showName = Math.min(fade(ct - 0.3), fade(NAME_SECONDS - ct));
  const qStart = total * quoteFrom;
  const showQuote = total > 6 ? Math.min(fade(ct - qStart), fade(total - 0.3 - ct)) : 0;
  let acc = 0;
  for (let i = 0; i < clips.length; i++) {
    const l = len(clips[i]);
    if (ct < acc + l) return { kind: "clip", index: i, clipTime: clips[i].start + (ct - acc), p: ct / total, showName, showQuote, outStart: INTRO_SECONDS + acc };
    acc += l;
  }
  return { kind: "outro", p: 0 };
}

export interface Caption {
  start: number; // output seconds
  end: number;
  text: string;
}

/** Maps per-clip transcript segments (source seconds) onto the output timeline, dropping trimmed parts. */
export function mapCaptions(perClip: Array<Array<{ start: number; end: number; text: string }>>, clips: ClipSpan[]): Caption[] {
  const out: Caption[] = [];
  let acc = INTRO_SECONDS;
  clips.forEach((c, i) => {
    for (const s of perClip[i] ?? []) {
      const a = Math.max(s.start, c.start);
      const b = Math.min(s.end, c.end);
      const text = s.text.trim();
      if (b - a > 0.15 && text) out.push({ start: acc + (a - c.start), end: acc + (b - c.start), text });
    }
    acc += len(c);
  });
  return out;
}

export const captionAt = (t: number, captions: Caption[]): string | null => captions.find((c) => t >= c.start && t < c.end)?.text ?? null;

/** Splits long transcript segments into short on-screen lines (about 6 words), timed proportionally. */
export function chunkCaptions(caps: Caption[], maxWords = 6): Caption[] {
  return caps.flatMap((c) => {
    const words = c.text.split(/\s+/).filter(Boolean);
    if (words.length <= maxWords) return [c];
    const n = Math.ceil(words.length / maxWords);
    const d = (c.end - c.start) / n;
    return Array.from({ length: n }, (_, i) => ({ start: c.start + i * d, end: c.start + (i + 1) * d, text: words.slice(i * maxWords, (i + 1) * maxWords).join(" ") }));
  });
}
