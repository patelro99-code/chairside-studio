/**
 * Browser compositor for Arc videos: draws onto a canvas and records it with MediaRecorder.
 * Runs entirely on the user's device (no server video stack), so patient footage never leaves it.
 * Only global, whole-frame adjustments exist here: nothing retouches faces or teeth.
 */
import { type Look, lookToFilter } from "@chairside/content/look";
import { type Caption, captionAt, type ClipSpan, coverRect, END_CARD_SECONDS, INTRO_SECONDS, layersAt, sequencePhase, pickMimeType, type Shot, testimonialPhase, wrapText } from "./timeline";

export interface Brand {
  practiceName: string;
  primary: string;
  accent: string;
  /** The practice's chosen labels (may be empty). */
  disclosure: string[];
  cta: string;
  contact: string | null;
  logo: HTMLImageElement | null;
}

export const fontFamily = () => (typeof document === "undefined" ? "sans-serif" : getComputedStyle(document.body).fontFamily || "sans-serif");
/** Arc's display face for titles and quotes (falls back to the body face). */
export const displayFamily = () => {
  if (typeof document === "undefined") return "sans-serif";
  const v = getComputedStyle(document.documentElement).getPropertyValue("--font-cormorant").trim();
  return v ? `${v}, ${fontFamily()}` : fontFamily();
};

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.decoding = "async";
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error("Couldn't load an image for the video."));
    i.src = src;
  });
}

type Src = HTMLImageElement | HTMLVideoElement;
const size = (s: Src) => (s instanceof HTMLVideoElement ? { w: s.videoWidth || 16, h: s.videoHeight || 9 } : { w: s.naturalWidth || 16, h: s.naturalHeight || 9 });

/** Cover-fill, or (when the source shape is far from the canvas) fit over a blurred fill: no awkward crops of faces. */
export function drawSource(ctx: CanvasRenderingContext2D, src: Src, w: number, h: number, l = { scale: 1, dx: 0, dy: 0 }, filter = "none", fitAbove = 0.55) {
  const { w: sw, h: sh } = size(src);
  const mismatch = Math.abs(Math.log(sw / sh / (w / h)));
  ctx.save();
  if (mismatch > fitAbove) {
    const bg = coverRect(sw, sh, w, h, { scale: 1.15, dx: 0, dy: 0 });
    ctx.filter = `blur(${Math.round(w / 28)}px) brightness(0.6) saturate(1.1)${filter !== "none" ? ` ${filter}` : ""}`;
    ctx.drawImage(src, bg.x, bg.y, bg.w, bg.h);
    const fit = Math.min(w / sw, h / sh) * l.scale;
    ctx.filter = filter;
    ctx.drawImage(src, (w - sw * fit) / 2 + l.dx * w, (h - sh * fit) / 2 + l.dy * h, sw * fit, sh * fit);
  } else {
    const r = coverRect(sw, sh, w, h, l);
    ctx.filter = filter;
    ctx.drawImage(src, r.x, r.y, r.w, r.h);
  }
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** The label band: drawn last and readable whenever the practice shows labels. Returns its height. */
function disclosureLayout(ctx: CanvasRenderingContext2D, w: number, h: number, brand: Brand) {
  const fs = Math.round(Math.min(w, h) * 0.022);
  ctx.font = `500 ${fs}px ${fontFamily()}`;
  const lines = brand.disclosure.flatMap((d) => wrapText(d, w * 0.9, (s) => ctx.measureText(s).width, 2)).slice(0, 3);
  const pad = fs * 0.9;
  // No lines (the practice switched every label off): no band at all.
  return { fs, lines, pad, bh: lines.length ? lines.length * fs * 1.35 + pad * 2 : 0 };
}

export const disclosureHeight = (ctx: CanvasRenderingContext2D, w: number, h: number, brand: Brand) => disclosureLayout(ctx, w, h, brand).bh;

export function drawDisclosure(ctx: CanvasRenderingContext2D, w: number, h: number, brand: Brand): number {
  const { fs, lines, pad, bh } = disclosureLayout(ctx, w, h, brand);
  if (!lines.length) return 0;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.font = `500 ${fs}px ${fontFamily()}`;
  ctx.fillStyle = "rgba(10,14,22,0.72)";
  ctx.fillRect(0, h - bh, w, bh);
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  lines.forEach((l, i) => ctx.fillText(l, w / 2, h - bh + pad + i * fs * 1.35));
  ctx.restore();
  return bh;
}

export function drawEndCard(ctx: CanvasRenderingContext2D, w: number, h: number, brand: Brand, p: number, title?: string) {
  const f = fontFamily();
  ctx.save();
  ctx.fillStyle = brand.primary;
  ctx.fillRect(0, 0, w, h);
  const g = ctx.createRadialGradient(w * 0.8, h * 0.15, 0, w * 0.8, h * 0.15, Math.max(w, h) * 0.8);
  g.addColorStop(0, "rgba(255,255,255,0.16)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const rise = (1 - Math.min(1, p * 3)) * h * 0.02;
  const unit = Math.min(w, h);
  let y = h * 0.32 + rise;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.globalAlpha = Math.min(1, p * 4);
  if (brand.logo) {
    const lh = unit * 0.14;
    const lw = Math.min(w * 0.5, (brand.logo.naturalWidth / brand.logo.naturalHeight) * lh);
    const lhh = lw / (brand.logo.naturalWidth / brand.logo.naturalHeight);
    ctx.fillStyle = "#fff";
    roundRect(ctx, (w - lw) / 2 - unit * 0.03, y - unit * 0.03, lw + unit * 0.06, lhh + unit * 0.06, unit * 0.03);
    ctx.fill();
    ctx.drawImage(brand.logo, (w - lw) / 2, y, lw, lhh);
    y += lhh + unit * 0.08;
  }
  ctx.fillStyle = "#fff";
  ctx.font = `700 ${Math.round(unit * 0.075)}px ${displayFamily()}`;
  for (const line of wrapText(title ?? brand.practiceName, w * 0.84, (s) => ctx.measureText(s).width, 2)) {
    ctx.fillText(line, w / 2, y);
    y += unit * 0.09;
  }
  y += unit * 0.03;
  ctx.font = `600 ${Math.round(unit * 0.04)}px ${f}`;
  const cta = brand.cta;
  const cw = ctx.measureText(cta).width + unit * 0.1;
  ctx.fillStyle = brand.accent;
  roundRect(ctx, (w - cw) / 2, y, cw, unit * 0.09, unit * 0.045);
  ctx.fill();
  ctx.fillStyle = readableOn(brand.accent);
  ctx.textBaseline = "middle";
  ctx.fillText(cta, w / 2, y + unit * 0.045);
  if (brand.contact) {
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = `500 ${Math.round(unit * 0.032)}px ${f}`;
    ctx.fillText(brand.contact, w / 2, y + unit * 0.16);
  }
  ctx.restore();
}

/** Black or white text, whichever reads better on the colour. */
export function readableOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#fff";
  const n = parseInt(m[1], 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum > 0.6 ? "#0f172a" : "#fff";
}

/* ---------- Design → motion video ---------- */

export function drawShotsFrame(ctx: CanvasRenderingContext2D, w: number, h: number, shots: Shot[], imgs: HTMLImageElement[], brand: Brand, t: number) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  for (const l of layersAt(shots, t)) {
    ctx.globalAlpha = l.alpha;
    if (l.shot === -1) {
      const into = t - shots.reduce((n, s) => n + s.seconds, 0);
      drawEndCard(ctx, w, h, brand, Math.max(0, into) / END_CARD_SECONDS);
    } else {
      // Designs carry text and their own disclosure line: the camera moves inside the frame, never past
      // its edges (0.92 to 1.0 of a fit over a soft blurred fill), so nothing is ever cropped off.
      const scale = Math.min(1, 0.92 + (l.scale - 1) * 0.8);
      const room = (1 - scale) / 2;
      drawSource(ctx, imgs[l.shot], w, h, { scale, dx: Math.max(-room, Math.min(room, l.dx * 0.4)), dy: 0 }, "none", -1);
    }
  }
  ctx.globalAlpha = 1;
}

/* ---------- Testimonial ---------- */

export interface TestimonialText {
  firstName: string;
  treatment: string;
  quote: string;
  title: string;
}

export function drawTestimonialFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  video: HTMLVideoElement,
  brand: Brand,
  text: TestimonialText,
  t: number,
  trim: { start: number; end: number },
  brighten: number,
  fill = false,
) {
  const f = fontFamily();
  const unit = Math.min(w, h);
  const phase = testimonialPhase(t, trim.start, trim.end);
  const filter = brighten > 0 ? `brightness(${1 + brighten}) contrast(${1 + brighten / 3})` : "none";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);

  if (phase.kind === "outro") {
    drawSource(ctx, video, w, h, { scale: 1, dx: 0, dy: 0 }, filter);
    ctx.globalAlpha = Math.min(1, phase.p * 5);
    drawEndCard(ctx, w, h, brand, phase.p);
    ctx.globalAlpha = 1;
    drawDisclosure(ctx, w, h, brand);
    return;
  }

  if (phase.kind === "intro") {
    drawSource(ctx, video, w, h, { scale: 1.08 - 0.04 * phase.p, dx: 0, dy: 0 }, `blur(${Math.round(unit / 40)}px) brightness(0.5)`);
    const a = Math.min(1, phase.p * 3) * Math.min(1, (1 - phase.p) * 6 + 0.001);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const x = w * 0.08;
    let y = h * 0.4;
    ctx.fillStyle = brand.accent;
    ctx.fillRect(x, y - unit * 0.05, unit * 0.12 * Math.min(1, phase.p * 2.5), unit * 0.012);
    ctx.fillStyle = "#fff";
    ctx.font = `700 ${Math.round(unit * 0.085)}px ${displayFamily()}`;
    for (const line of wrapText(text.title, w * 0.84, (s) => ctx.measureText(s).width, 3)) {
      ctx.fillText(line, x, y);
      y += unit * 0.1;
    }
    ctx.font = `500 ${Math.round(unit * 0.036)}px ${f}`;
    ctx.fillStyle = "rgba(255,255,255,0.82)";
    ctx.fillText(brand.practiceName, x, y + unit * 0.02);
    ctx.restore();
    drawDisclosure(ctx, w, h, brand);
    return;
  }

  // Fade in from the intro over the first 0.4 s.
  const inFade = Math.min(1, (t - INTRO_SECONDS) / 0.4);
  drawSource(ctx, video, w, h, { scale: 1 + 0.03 * phase.p, dx: 0, dy: 0 }, filter, fill ? 99 : 0.55);
  if (inFade < 1) {
    ctx.fillStyle = `rgba(0,0,0,${0.5 * (1 - inFade)})`;
    ctx.fillRect(0, 0, w, h);
  }
  const band = disclosureHeight(ctx, w, h, brand);

  if (phase.showName > 0) {
    ctx.save();
    ctx.globalAlpha = phase.showName;
    const fs = Math.round(unit * 0.046);
    ctx.font = `700 ${fs}px ${f}`;
    const nameW = ctx.measureText(text.firstName).width;
    ctx.font = `500 ${Math.round(fs * 0.72)}px ${f}`;
    const subW = ctx.measureText(text.treatment).width;
    const bw = Math.max(nameW, subW) + unit * 0.09;
    const bh = fs * 2.5;
    const x = w * 0.06 - (1 - phase.showName) * unit * 0.04;
    const y = h - band - bh - unit * 0.05;
    ctx.fillStyle = "rgba(255,255,255,0.94)";
    roundRect(ctx, x, y, bw, bh, unit * 0.02);
    ctx.fill();
    ctx.fillStyle = brand.accent;
    ctx.fillRect(x, y + unit * 0.02, unit * 0.012, bh - unit * 0.04);
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillStyle = "#0f172a";
    ctx.font = `700 ${fs}px ${f}`;
    ctx.fillText(text.firstName, x + unit * 0.045, y + fs * 0.35);
    ctx.fillStyle = "#475569";
    ctx.font = `500 ${Math.round(fs * 0.72)}px ${f}`;
    ctx.fillText(text.treatment, x + unit * 0.045, y + fs * 1.45);
    ctx.restore();
  }

  if (phase.showQuote > 0 && text.quote.trim()) {
    ctx.save();
    ctx.globalAlpha = phase.showQuote;
    const fs = Math.round(unit * 0.058);
    ctx.font = `700 ${fs}px ${displayFamily()}`;
    const lines = wrapText(`“${text.quote.trim().replace(/^["“]|["”]$/g, "")}”`, w * 0.8, (s) => ctx.measureText(s).width, 4);
    const lh = fs * 1.22;
    const bh = lines.length * lh + unit * 0.08;
    const y = h - band - bh - unit * 0.05;
    const g = ctx.createLinearGradient(0, y - unit * 0.15, 0, h);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.35, "rgba(0,0,0,0.55)");
    g.addColorStop(1, "rgba(0,0,0,0.7)");
    ctx.fillStyle = g;
    ctx.fillRect(0, y - unit * 0.15, w, h - y + unit * 0.15);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    lines.forEach((l, i) => ctx.fillText(l, w / 2, y + unit * 0.04 + i * lh));
    ctx.restore();
  }
  drawDisclosure(ctx, w, h, brand);
}

/* ---------- Edited video (multi-clip, look, captions) ---------- */

export interface EditFrameOpts {
  videos: HTMLVideoElement[];
  clips: ClipSpan[];
  brand: Brand;
  text: TestimonialText;
  look: Look;
  fill: boolean;
  captions: Caption[];
}

function vignetteOver(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number) {
  if (amount <= 0) return;
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) / 2);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(0,0,0,${(amount * 0.6).toFixed(3)})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

export function drawEditFrame(ctx: CanvasRenderingContext2D, w: number, h: number, t: number, o: EditFrameOpts) {
  const ph = sequencePhase(t, o.clips);
  const unit = Math.min(w, h);
  const filter = lookToFilter(o.look);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  const first = o.videos[0];
  if (!first) return;

  if (ph.kind === "intro") {
    drawSource(ctx, first, w, h, { scale: 1.08 - 0.04 * ph.p, dx: 0, dy: 0 }, `blur(${Math.round(unit / 40)}px) brightness(0.5)`);
    const a = Math.min(1, ph.p * 3) * Math.min(1, (1 - ph.p) * 6 + 0.001);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    const x = w * 0.08;
    let y = h * 0.4;
    ctx.fillStyle = o.brand.accent;
    ctx.fillRect(x, y - unit * 0.05, unit * 0.12 * Math.min(1, ph.p * 2.5), unit * 0.012);
    ctx.fillStyle = "#fff";
    ctx.font = `700 ${Math.round(unit * 0.085)}px ${displayFamily()}`;
    for (const line of wrapText(o.text.title, w * 0.84, (s) => ctx.measureText(s).width, 3)) {
      ctx.fillText(line, x, y);
      y += unit * 0.1;
    }
    ctx.font = `500 ${Math.round(unit * 0.036)}px ${fontFamily()}`;
    ctx.fillStyle = "rgba(255,255,255,0.82)";
    ctx.fillText(o.brand.practiceName, x, y + unit * 0.02);
    ctx.restore();
    drawDisclosure(ctx, w, h, o.brand);
    return;
  }

  if (ph.kind === "outro") {
    const last = o.videos[o.videos.length - 1];
    drawSource(ctx, last, w, h, { scale: 1, dx: 0, dy: 0 }, filter);
    ctx.globalAlpha = Math.min(1, ph.p * 5);
    drawEndCard(ctx, w, h, o.brand, ph.p);
    ctx.globalAlpha = 1;
    drawDisclosure(ctx, w, h, o.brand);
    return;
  }

  const v = o.videos[ph.index] ?? first;
  drawSource(ctx, v, w, h, { scale: 1 + 0.03 * ph.p, dx: 0, dy: 0 }, filter, o.fill ? 99 : 0.55);
  vignetteOver(ctx, w, h, o.look.vignette);
  const inFade = Math.min(1, (t - INTRO_SECONDS) / 0.4);
  if (inFade < 1) {
    ctx.fillStyle = `rgba(0,0,0,${0.5 * (1 - inFade)})`;
    ctx.fillRect(0, 0, w, h);
  }
  const band = disclosureHeight(ctx, w, h, o.brand);
  const caption = captionAt(t, o.captions);

  if (ph.showName > 0 && o.text.firstName) {
    ctx.save();
    ctx.globalAlpha = ph.showName;
    const fs = Math.round(unit * 0.046);
    ctx.font = `700 ${fs}px ${fontFamily()}`;
    const nameW = ctx.measureText(o.text.firstName).width;
    ctx.font = `500 ${Math.round(fs * 0.72)}px ${fontFamily()}`;
    const subW = o.text.treatment ? ctx.measureText(o.text.treatment).width : 0;
    const bw = Math.max(nameW, subW) + unit * 0.09;
    const bh = o.text.treatment ? fs * 2.5 : fs * 1.7;
    const x = w * 0.06 - (1 - ph.showName) * unit * 0.04;
    const y = h * 0.12;
    ctx.fillStyle = "rgba(255,255,255,0.94)";
    roundRect(ctx, x, y, bw, bh, unit * 0.02);
    ctx.fill();
    ctx.fillStyle = o.brand.accent;
    ctx.fillRect(x, y + unit * 0.02, unit * 0.012, bh - unit * 0.04);
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillStyle = "#0f172a";
    ctx.font = `700 ${fs}px ${fontFamily()}`;
    ctx.fillText(o.text.firstName, x + unit * 0.045, y + fs * 0.35);
    if (o.text.treatment) {
      ctx.fillStyle = "#475569";
      ctx.font = `500 ${Math.round(fs * 0.72)}px ${fontFamily()}`;
      ctx.fillText(o.text.treatment, x + unit * 0.045, y + fs * 1.45);
    }
    ctx.restore();
  }

  if (caption) {
    ctx.save();
    const fs = Math.round(unit * 0.05);
    ctx.font = `700 ${fs}px ${fontFamily()}`;
    const lines = wrapText(caption, w * 0.84, (s) => ctx.measureText(s).width, 2);
    const lh = fs * 1.25;
    const bh = lines.length * lh + fs * 0.6;
    const y = h - band - bh - unit * 0.06;
    const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + fs * 1.2;
    ctx.fillStyle = "rgba(0,0,0,0.62)";
    roundRect(ctx, (w - bw) / 2, y, bw, bh, fs * 0.4);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    lines.forEach((l, i) => ctx.fillText(l, w / 2, y + fs * 0.3 + i * lh));
    ctx.restore();
  } else if (ph.showQuote > 0 && o.text.quote.trim()) {
    ctx.save();
    ctx.globalAlpha = ph.showQuote;
    const fs = Math.round(unit * 0.058);
    ctx.font = `700 ${fs}px ${displayFamily()}`;
    const lines = wrapText(`\u201C${o.text.quote.trim().replace(/^["\u201C]|["\u201D]$/g, "")}\u201D`, w * 0.8, (s) => ctx.measureText(s).width, 4);
    const lh = fs * 1.22;
    const bh = lines.length * lh + unit * 0.08;
    const y = h - band - bh - unit * 0.05;
    const g = ctx.createLinearGradient(0, y - unit * 0.15, 0, h);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.35, "rgba(0,0,0,0.55)");
    g.addColorStop(1, "rgba(0,0,0,0.7)");
    ctx.fillStyle = g;
    ctx.fillRect(0, y - unit * 0.15, w, h - y + unit * 0.15);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    lines.forEach((l, i) => ctx.fillText(l, w / 2, y + unit * 0.04 + i * lh));
    ctx.restore();
  }
  drawDisclosure(ctx, w, h, o.brand);
}

/* ---------- Recording ---------- */

export interface Recording {
  blob: Blob;
  ext: "mp4" | "webm";
}

/**
 * Records `seconds` of the canvas in real time while `tick(t)` draws each frame. Optional audio
 * track (e.g. the testimonial's own sound). Resolves with the finished file.
 */
export async function recordCanvas(opts: {
  canvas: HTMLCanvasElement;
  seconds: number;
  tick: (t: number) => void;
  audio?: MediaStream | null;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}): Promise<Recording> {
  const picked = pickMimeType((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t));
  if (!picked) throw new Error("This browser can't record video. Use Chrome, Edge or Safari on a computer.");
  const stream = opts.canvas.captureStream(30);
  for (const track of opts.audio?.getAudioTracks() ?? []) stream.addTrack(track);
  const rec = new MediaRecorder(stream, { mimeType: picked.mime, videoBitsPerSecond: 10_000_000, audioBitsPerSecond: 160_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
  opts.tick(0);
  rec.start(250);
  const t0 = performance.now();
  await new Promise<void>((resolve, reject) => {
    const loop = () => {
      if (opts.signal?.aborted) return reject(new Error("Stopped."));
      const t = (performance.now() - t0) / 1000;
      if (t >= opts.seconds) return resolve();
      opts.tick(t);
      opts.onProgress?.(t / opts.seconds);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }).finally(() => {
    if (rec.state !== "inactive") rec.stop();
  });
  await stopped;
  return { blob: new Blob(chunks, { type: picked.mime.split(";")[0] }), ext: picked.ext };
}

export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

