"use client";

import { useEffect, useRef, useState } from "react";
import { PhoneFrame } from "@/components/mockups";
import { buttonClass } from "@/components/ui";
import { reelClock, shouldPlay } from "@/lib/reel-clock";
import { type Brand, drawShotsFrame, loadImage } from "@/lib/video/compose";
import { autoShots, totalSeconds } from "@/lib/video/timeline";

/**
 * The homepage hero: a Reel playing live, drawn by the same engine practices use to make theirs.
 * The first frame is an ordinary image, so the phone is never empty. The drawing loop runs only while the
 * phone is on screen, the tab is open and nobody has paused it. Reduced motion starts paused.
 */
export function HeroReel({ frames, practiceName, disclosure }: { frames: string[]; practiceName: string; disclosure: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const sync = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let raf = 0;
    let live = true;
    let onScreen = false;
    let draw: ((seconds: number) => void) | null = null;
    const clock = reelClock();
    const W = 540;
    const H = 960;
    const brand: Brand = { practiceName, primary: "#1B2533", accent: "#B89B6A", disclosure: [disclosure], cta: "Book a consultation", contact: "harboursmile.example", logo: null };

    const loop = () => {
      draw?.(clock.seconds(performance.now()));
      raf = requestAnimationFrame(loop);
    };
    sync.current = () => {
      cancelAnimationFrame(raf);
      if (draw && shouldPlay({ paused: pausedRef.current, onScreen, tabVisible: document.visibilityState === "visible" })) {
        clock.play(performance.now());
        raf = requestAnimationFrame(loop);
      } else clock.stop(performance.now());
    };

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      pausedRef.current = true;
      setPaused(true);
    }
    const seen = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting;
      sync.current();
    });
    seen.observe(canvas);
    const onVisibility = () => sync.current();
    document.addEventListener("visibilitychange", onVisibility);

    Promise.all(frames.map(loadImage))
      .then((imgs) => {
        const ctx = canvas.getContext("2d");
        if (!live || !ctx) return;
        const shots = autoShots(frames, 3);
        const total = totalSeconds(shots);
        draw = (s) => drawShotsFrame(ctx, W, H, shots, imgs, brand, s % total);
        draw(pausedRef.current ? 1.5 : 0);
        setReady(true);
        sync.current();
      })
      .catch(() => {});
    return () => {
      live = false;
      cancelAnimationFrame(raf);
      seen.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      sync.current = () => {};
    };
  }, [frames, practiceName, disclosure]);

  const toggle = () => {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
    sync.current();
  };

  return (
    <>
      <div className="relative">
        <div aria-hidden className="absolute -right-3 -top-3 h-full w-full rounded-[2.4rem] border border-accent/50" />
        <PhoneFrame>
          <div className="relative aspect-[9/16] bg-ink">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={frames[0]} alt="" width={540} height={960} className="absolute inset-0 h-full w-full object-contain" />
            <canvas ref={ref} width={540} height={960} role="img" aria-label="An example Reel made by Arc for a fictional practice" className={`relative h-full w-full transition-opacity duration-700 ${ready ? "opacity-100" : "opacity-0"}`} />
          </div>
        </PhoneFrame>
      </div>
      {/* Under the phone, never over the Reel. The space is kept while it loads, so nothing jumps. */}
      <div className="mt-4 flex min-h-8 justify-center">
        {ready && (
          <button type="button" onClick={toggle} aria-label={paused ? "Play the example Reel" : "Pause the example Reel"} className={buttonClass("secondary", "sm")}>
            {paused ? "Play" : "Pause"}
          </button>
        )}
      </div>
    </>
  );
}
