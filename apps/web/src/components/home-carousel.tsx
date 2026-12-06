"use client";

import { useEffect, useState } from "react";

const SLIDES = [
  { bg: "from-teal-600 to-cyan-500", kicker: "Patient guide", title: "Life with a dental implant", body: "Healing usually takes three to six months while the bone bonds to the implant." },
  { bg: "from-violet-600 to-fuchsia-500", kicker: "Good to know", title: "Implants need daily care too", body: "Brush twice a day and clean between teeth with interdental brushes." },
  { bg: "from-amber-500 to-rose-500", kicker: "Next step", title: "Is an implant right for you?", body: "Ask us at your next check-up and we'll talk through every option." },
];

/** Interactive carousel mockup for the public homepage (auto-advances, swipeable dots). */
export function HomeCarousel() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((x) => (x + 1) % SLIDES.length), 3500);
    return () => clearInterval(t);
  }, []);
  const s = SLIDES[i];
  return (
    <div>
      <div className={`relative aspect-[4/5] bg-gradient-to-br ${s.bg} p-5 text-white transition-colors duration-700`}>
        <span className="rounded-full bg-white/20 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider backdrop-blur">{s.kicker}</span>
        <span className="absolute right-4 top-5 text-[10px] font-medium text-white/80">{i + 1}/{SLIDES.length}</span>
        <div className="absolute inset-x-5 bottom-14">
          <h3 className="text-xl font-bold leading-tight">{s.title}</h3>
          <p className="mt-2 text-xs leading-relaxed text-white/90">{s.body}</p>
        </div>
        <p className="absolute inset-x-0 bottom-0 bg-black/25 px-5 py-2 text-[8px] text-white/90">Smile Dental · NHS &amp; private · Dr A Example GDC 000000</p>
        <button aria-label="Previous slide" onClick={() => setI((x) => (x + SLIDES.length - 1) % SLIDES.length)} className="absolute left-1 top-1/2 h-7 w-7 -translate-y-1/2 rounded-full bg-white/30 text-sm">‹</button>
        <button aria-label="Next slide" onClick={() => setI((x) => (x + 1) % SLIDES.length)} className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2 rounded-full bg-white/30 text-sm">›</button>
      </div>
      <div className="flex justify-center gap-1 py-2">
        {SLIDES.map((_, k) => (
          <button key={k} aria-label={`Slide ${k + 1}`} onClick={() => setI(k)} className={`h-1.5 rounded-full transition-all ${k === i ? "w-4 bg-sky-500" : "w-1.5 bg-stone-300"}`} />
        ))}
      </div>
    </div>
  );
}
