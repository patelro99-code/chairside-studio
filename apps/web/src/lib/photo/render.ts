/**
 * Browser photo renderer: framing (aspect, zoom, pan, rotate, flip) then a global look (light and
 * colour, vignette, sharpen). The same look engine is used for video, so a "Warm" photo and a "Warm"
 * Reel match.
 */
import { type Look, lookToFilter } from "@chairside/content/look";

export interface Framing {
  aspect: number | null; // width / height, null = original
  zoom: number; // 1..3
  panX: number; // -1..1
  panY: number; // -1..1
  rotate: 0 | 90 | 180 | 270;
  flip: boolean;
}

export const NO_FRAMING: Framing = { aspect: null, zoom: 1, panX: 0, panY: 0, rotate: 0, flip: false };

/** Output size for a source of (w, h) under a framing, capped on the long edge. */
export function outputSize(w: number, h: number, f: Framing, maxEdge = 2048): { w: number; h: number } {
  const [rw, rh] = f.rotate % 180 ? [h, w] : [w, h];
  const aspect = f.aspect ?? rw / rh;
  let ow = rw;
  let oh = rw / aspect;
  if (oh > rh) {
    oh = rh;
    ow = rh * aspect;
  }
  const s = Math.min(1, maxEdge / Math.max(ow, oh));
  return { w: Math.round(ow * s), h: Math.round(oh * s) };
}

export function drawFramed(ctx: CanvasRenderingContext2D, img: CanvasImageSource & { width: number; height: number }, f: Framing, w: number, h: number, filter = "none") {
  const iw = (img as HTMLImageElement).naturalWidth || img.width;
  const ih = (img as HTMLImageElement).naturalHeight || img.height;
  const [rw, rh] = f.rotate % 180 ? [ih, iw] : [iw, ih];
  const base = Math.max(w / rw, h / rh) * f.zoom;
  const slackX = (rw * base - w) / 2;
  const slackY = (rh * base - h) / 2;
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.filter = filter;
  ctx.translate(w / 2 + f.panX * slackX, h / 2 + f.panY * slackY);
  ctx.rotate((f.rotate * Math.PI) / 180);
  if (f.flip) ctx.scale(-1, 1);
  ctx.drawImage(img, (-iw * base) / 2, (-ih * base) / 2, iw * base, ih * base);
  ctx.restore();
}

function vignette(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number) {
  if (amount <= 0) return;
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) / 2);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(0,0,0,${(amount * 0.6).toFixed(3)})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

/** Unsharp-style 3x3 sharpen on the canvas pixels. */
function sharpen(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number) {
  if (amount <= 0) return;
  const src = ctx.getImageData(0, 0, w, h);
  const out = ctx.createImageData(w, h);
  const s = src.data;
  const o = out.data;
  const k = amount * 0.8;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        o[i] = s[i];
        o[i + 1] = s[i + 1];
        o[i + 2] = s[i + 2];
        o[i + 3] = s[i + 3];
        continue;
      }
      for (let c = 0; c < 3; c++) {
        const v = s[i + c] * (1 + 4 * k) - k * (s[i + c - 4] + s[i + c + 4] + s[i + c - w * 4] + s[i + c + w * 4]);
        o[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
      o[i + 3] = s[i + 3];
    }
  }
  ctx.putImageData(out, 0, 0);
}

export function renderPhoto(canvas: HTMLCanvasElement, img: HTMLImageElement, f: Framing, look: Look, maxEdge = 2048) {
  const { w, h } = outputSize(img.naturalWidth, img.naturalHeight, f, maxEdge);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: look.sharpen > 0 })!;
  drawFramed(ctx, img, f, w, h, lookToFilter(look));
  sharpen(ctx, w, h, look.sharpen);
  vignette(ctx, w, h, look.vignette);
}

/** Applies a look to a whole frame already on a canvas (used per video frame: no sharpen, too slow). */
export function applyVideoLook(ctx: CanvasRenderingContext2D, w: number, h: number, look: Look) {
  vignette(ctx, w, h, look.vignette);
}
