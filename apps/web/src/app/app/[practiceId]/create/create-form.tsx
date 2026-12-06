"use client";

import { useActionState, useState } from "react";
import { createContent, type ContentState } from "../content/actions";

const FORMATS = [
  ["social_post", "Social post", "Single 4:5 image + caption"],
  ["carousel", "Carousel", "3–8 swipeable slides"],
  ["story", "Story", "9:16 vertical frames"],
  ["reel", "Reel", "9:16 short video"],
  ["tv_video", "Waiting-room TV", "16:9 looping video"],
  ["leaflet", "Leaflet", "Print-ready PDF"],
  ["newsletter", "Newsletter", "Email-ready HTML"],
] as const;

export function CreateForm({
  practiceId,
  media,
  clinicians,
  defaultPaper,
}: {
  practiceId: string;
  media: Array<{ id: string; title: string | null; kind: string; bucket: string }>;
  clinicians: Array<{ id: string; display_name: string; registration_number: string | null }>;
  defaultPaper: "A4" | "LETTER";
}) {
  const [state, action, pending] = useActionState<ContentState, FormData>(createContent.bind(null, practiceId), { ok: false, message: null });
  const [format, setFormat] = useState<string>("carousel");

  return (
    <form action={action} className="space-y-6">
      <fieldset>
        <legend className="text-sm font-medium">Format</legend>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {FORMATS.map(([v, l, d]) => (
            <label key={v} className={`cursor-pointer rounded-lg border p-3 text-sm ${format === v ? "border-brand bg-white ring-1 ring-brand" : "border-stone-200 bg-white"}`}>
              <input type="radio" name="format" value={v} checked={format === v} onChange={() => setFormat(v)} className="sr-only" />
              <span className="font-medium">{l}</span>
              <span className="block text-xs text-stone-500">{d}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="block text-sm">
        <span className="font-medium">Topic</span>
        <input name="topic" required minLength={3} maxLength={200} placeholder="e.g. Looking after your new dental implant" className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2" />
      </label>

      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block text-sm">
          <span className="font-medium">Audience</span>
          <select name="audience" defaultValue="patients" className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2">
            <option value="patients">Patients</option>
            <option value="referring_dentists">Referring dentists</option>
          </select>
        </label>
        {format === "leaflet" && (
          <label className="block text-sm">
            <span className="font-medium">Paper size</span>
            <select name="paperSize" defaultValue={defaultPaper} className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2">
              <option value="A4">A4</option>
              <option value="A5">A5</option>
              <option value="LETTER">US Letter</option>
            </select>
          </label>
        )}
        <label className="block text-sm sm:col-span-1">
          <span className="font-medium">Call to action (optional)</span>
          <input name="callToAction" maxLength={160} placeholder="Ask us at your next check-up" className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2" />
        </label>
      </div>

      {clinicians.length > 0 && (
        <fieldset>
          <legend className="text-sm font-medium">Clinicians named on this asset</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            {clinicians.map((c) => (
              <label key={c.id} className="flex items-center gap-2 rounded-md border border-stone-200 bg-white px-3 py-1.5 text-sm">
                <input type="checkbox" name="clinicians" value={c.id} defaultChecked={clinicians.length === 1} />
                {c.display_name}
                {c.registration_number ? <span className="text-xs text-stone-500">GDC {c.registration_number}</span> : <span className="text-xs text-red-700">no GDC no.</span>}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {format !== "newsletter" && (
        <fieldset>
          <legend className="text-sm font-medium">Photos (anonymised only)</legend>
          {media.length === 0 ? (
            <p className="mt-1 text-xs text-stone-500">No confirmed photos yet. Text-only designs work too.</p>
          ) : (
            <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6">
              {media.map((m) => (
                <label key={m.id} className="relative block cursor-pointer">
                  <input type="checkbox" name="media" value={m.id} className="peer absolute left-1 top-1 z-10" />
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/app/${practiceId}/media/file/${m.id}/thumb`} alt={m.title ?? m.kind} className="aspect-square w-full rounded border border-stone-200 object-cover peer-checked:ring-2 peer-checked:ring-brand" />
                  {m.bucket === "clinical-vault" && <span className="absolute bottom-1 left-1 rounded bg-purple-700 px-1 text-[9px] text-white">vault</span>}
                </label>
              ))}
            </div>
          )}
        </fieldset>
      )}

      <button disabled={pending} className="rounded-md bg-brand px-5 py-2.5 text-sm font-medium text-white disabled:opacity-60">
        {pending ? "Drafting from your seminar material…" : "Generate draft"}
      </button>
      {state.message && <p className="text-sm text-red-700">{state.message}</p>}
    </form>
  );
}
