"use client";

import { useEffect, useRef, useState } from "react";
import { type Brand, drawShotsFrame, loadImage } from "@/lib/video/compose";
import { autoShots, totalSeconds } from "@/lib/video/timeline";

/**
 * The homepage hero: a Reel playing live, drawn by the same engine practices use to make theirs.
 * Reduced motion shows a still frame.
 */
export function HeroReel({ frames, practiceName, disclosure }: { frames: string[]; practiceName: string; disclosure: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let raf = 0;
    let live = true;
    const W = 540;
    const H = 960;
    const brand: Brand = { practiceName, primary: "#1E3A5F", accent: "#F2A7A0", disclosure: [disclosure], cta: "Book a consultation", contact: "harboursmile.example", logo: null };
    Promise.all(frames.map(loadImage))
      .then((imgs) => {
        if (!live || !ref.current) return;
        const ctx = ref.current.getContext("2d")!;
        const shots = autoShots(frames, 3);
        const total = totalSeconds(shots);
        setReady(true);
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return drawShotsFrame(ctx, W, H, shots, imgs, brand, 1.5);
        const t0 = performance.now();
        const loop = () => {
          drawShotsFrame(ctx, W, H, shots, imgs, brand, ((performance.now() - t0) / 1000) % total);
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
      })
      .catch(() => {});
    return () => {
      live = false;
      cancelAnimationFrame(raf);
    };
  }, [frames, practiceName, disclosure]);
  return <canvas ref={ref} width={540} height={960} role="img" aria-label="An example Reel made by Arc for a fictional practice" className={`h-full w-full transition-opacity duration-700 ${ready ? "opacity-100" : "opacity-0"}`} />;
}
