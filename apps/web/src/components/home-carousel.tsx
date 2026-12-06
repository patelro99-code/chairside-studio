"use client";

import { useEffect, useState } from "react";

/** Swipeable carousel showing real rendered slides (auto-advances). */
export function HomeCarousel({ slides, alt }: { slides: string[]; alt: string }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % slides.length), 3800);
    return () => clearInterval(t);
  }, [slides.length]);
  return (
    <div>
      <div className="relative aspect-[4/5] overflow-hidden">
        {slides.map((src, k) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={k} src={src} alt={`${alt}, slide ${k + 1}`} className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${k === i ? "opacity-100" : "opacity-0"}`} />
        ))}
        <button aria-label="Previous slide" onClick={() => setI((x) => (x + slides.length - 1) % slides.length)} className="absolute left-1.5 top-1/2 h-7 w-7 -translate-y-1/2 rounded-full bg-white/70 text-sm shadow">‹</button>
        <button aria-label="Next slide" onClick={() => setI((x) => (x + 1) % slides.length)} className="absolute right-1.5 top-1/2 h-7 w-7 -translate-y-1/2 rounded-full bg-white/70 text-sm shadow">›</button>
      </div>
      <div className="flex justify-center gap-1 py-2">
        {slides.map((_, k) => (
          <button key={k} aria-label={`Slide ${k + 1}`} onClick={() => setI(k)} className={`h-1.5 rounded-full transition-all ${k === i ? "w-4 bg-sky-500" : "w-1.5 bg-stone-300"}`} />
        ))}
      </div>
    </div>
  );
}
