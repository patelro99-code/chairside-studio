"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { confirmPhotos } from "./actions";

/** New photos (uploads and cloud sync) wait here for a one-tap "nothing identifying" check. */
export function PhotoCheck({ practiceId, assetIds }: { practiceId: string; assetIds: string[] }) {
  const router = useRouter();
  const [done, setDone] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const left = assetIds.filter((id) => !done.includes(id));
  if (!left.length) return null;
  return (
    <section className="mx-auto mt-8 max-w-3xl rounded-3xl bg-white/90 p-5 shadow-sm ring-1 ring-amber-200">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-stone-900">📸 {left.length} new photo{left.length === 1 ? "" : "s"} to check</h2>
        <p className="text-xs text-stone-500">No faces, names, tattoos or charts? Tap ✓.</p>
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        {left.map((id) => (
          <div key={id} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/app/${practiceId}/media/file/${id}/thumb`} alt="New clinical photo" className="h-24 w-24 rounded-2xl object-cover ring-1 ring-stone-200" />
            <div className="absolute inset-x-1 bottom-1 flex gap-1">
              <button
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await confirmPhotos(practiceId, [id]);
                    if (r.ok) {
                      setDone((d) => [...d, id]);
                      router.refresh();
                    }
                  })
                }
                className="flex-1 rounded-lg bg-emerald-500 py-0.5 text-xs font-bold text-white shadow"
                aria-label="Confirm photo is anonymous"
              >
                ✓
              </button>
              <Link href={`/app/${practiceId}/media/${id}`} className="flex-1 rounded-lg bg-white/90 py-0.5 text-center text-xs font-semibold text-stone-800 shadow" aria-label="Crop or cover this photo">
                ✎
              </Link>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
