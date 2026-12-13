"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { setPendingVideo } from "@/lib/video/pending";

/** The Studio's testimonial tile: click to open the Video studio, or drop a video straight onto it. */
export function VideoDropTile({ practiceId }: { practiceId: string }) {
  const router = useRouter();
  const [over, setOver] = useState(false);
  const href = `/studio/${practiceId}/video`;
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        router.push(href);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = [...(e.dataTransfer.files ?? [])].find((x) => x.type.startsWith("video/"));
        if (f) setPendingVideo(f);
        router.push(href);
      }}
      className={`group flex items-center gap-4 rounded-3xl bg-ink p-5 text-white transition hover:bg-black ${over ? "ring-4 ring-gum" : ""}`}
    >
      <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gum text-ink">
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor">
          <path d="M8 5.5v13l11-6.5z" />
        </svg>
      </span>
      <span>
        <span className="block font-display text-lg font-semibold">{over ? "Drop to make a video" : "Make a video from a clip"}</span>
        <span className="block text-sm text-white/70">Drag a testimonial or practice video here. Arc makes it a branded Reel.</span>
      </span>
    </a>
  );
}
