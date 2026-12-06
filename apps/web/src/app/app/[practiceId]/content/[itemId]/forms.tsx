"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import type { ContentBody, ContentFormat, ThemeOverride } from "@chairside/content";
import { approveContent, attachLink, saveContent, type ContentState } from "../actions";

const initial: ContentState = { ok: false, message: null };

export function ApproveButton({ practiceId, itemId, disabled }: { practiceId: string; itemId: string; disabled: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<ContentState | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="text-right">
      <button
        disabled={disabled || pending}
        onClick={() => start(async () => { setMsg(await approveContent(practiceId, itemId)); router.refresh(); })}
        className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
      >
        Approve for publishing
      </button>
      {msg?.message && <p className={`mt-1 text-xs ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.message}</p>}
    </div>
  );
}

export function LinkForm({ practiceId, itemId }: { practiceId: string; itemId: string }) {
  const [s, action, pending] = useActionState(attachLink.bind(null, practiceId, itemId), initial);
  return (
    <form action={action} className="mt-2 space-y-2">
      <input name="destination" required placeholder="https://your-practice.co.uk/implants" className="w-full rounded-md border border-stone-300 px-2 py-1.5 text-xs" />
      <button disabled={pending} className="rounded-md border border-stone-300 px-3 py-1.5 text-xs">
        Create short link + QR
      </button>
      {s.message && <p className={`text-xs ${s.ok ? "text-green-700" : "text-red-700"}`}>{s.message}</p>}
    </form>
  );
}

export function ContentEditor({
  practiceId,
  itemId,
  body,
  format,
  overrideTheme,
  themeOverride,
  brand,
}: {
  practiceId: string;
  itemId: string;
  body: ContentBody;
  format: ContentFormat;
  overrideTheme: boolean;
  themeOverride: ThemeOverride | null;
  brand: { color_primary: string; color_accent: string; color_surface: string; color_text: string; enforce_brand_theme_by_default: boolean };
}) {
  const router = useRouter();
  const [b, setB] = useState<ContentBody>(body);
  const [override, setOverride] = useState(overrideTheme);
  const [s, action, pending] = useActionState(async (prev: ContentState, fd: FormData) => {
    const r = await saveContent(practiceId, itemId, prev, fd);
    router.refresh();
    return r;
  }, initial);
  const set = <K extends keyof ContentBody>(k: K, v: ContentBody[K]) => setB((x) => ({ ...x, [k]: v }));
  const input = "w-full rounded-md border border-stone-300 px-2 py-1.5 text-sm";

  return (
    <form action={action} className="space-y-5 rounded-lg border border-stone-200 bg-white p-5">
      <input type="hidden" name="body" value={JSON.stringify(b)} />
      <h2 className="font-semibold">Edit text</h2>
      <label className="block text-sm">
        <span className="text-stone-600">Title</span>
        <input value={b.title} onChange={(e) => set("title", e.target.value)} className={input} />
      </label>
      <label className="block text-sm">
        <span className="text-stone-600">Hook</span>
        <input value={b.hook} onChange={(e) => set("hook", e.target.value)} className={input} />
      </label>
      {b.frames.length > 0 && (
        <div className="space-y-3">
          <p className="text-sm text-stone-600">{format === "reel" || format === "tv_video" ? "Scenes" : "Slides"}</p>
          {b.frames.map((f, i) => (
            <div key={i} className="grid gap-2 rounded-md bg-stone-50 p-2 sm:grid-cols-[1fr_2fr_70px]">
              <input value={f.heading} onChange={(e) => set("frames", b.frames.map((x, j) => (j === i ? { ...x, heading: e.target.value } : x)))} className={input} />
              <textarea rows={2} value={f.body} onChange={(e) => set("frames", b.frames.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} className={input} />
              <input type="number" min={2} max={15} title="Seconds" value={f.seconds ?? 5} onChange={(e) => set("frames", b.frames.map((x, j) => (j === i ? { ...x, seconds: Number(e.target.value) } : x)))} className={input} />
            </div>
          ))}
        </div>
      )}
      {b.sections.length > 0 && (format === "leaflet" || format === "newsletter") && (
        <div className="space-y-3">
          <p className="text-sm text-stone-600">Sections</p>
          {b.sections.map((sct, i) => (
            <div key={i} className="space-y-1 rounded-md bg-stone-50 p-2">
              <input value={sct.heading} onChange={(e) => set("sections", b.sections.map((x, j) => (j === i ? { ...x, heading: e.target.value } : x)))} className={input} />
              <textarea rows={4} value={sct.body} onChange={(e) => set("sections", b.sections.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} className={input} />
            </div>
          ))}
        </div>
      )}
      {format !== "leaflet" && format !== "tv_video" && format !== "newsletter" && (
        <>
          <label className="block text-sm">
            <span className="text-stone-600">Caption</span>
            <textarea rows={6} value={b.caption} onChange={(e) => set("caption", e.target.value)} className={input} />
          </label>
          <label className="block text-sm">
            <span className="text-stone-600">Hashtags</span>
            <input value={b.hashtags.join(" ")} onChange={(e) => set("hashtags", e.target.value.split(/\s+/).filter(Boolean))} className={input} />
          </label>
          <label className="block text-sm">
            <span className="text-stone-600">Alt text (accessibility)</span>
            <input value={b.altText} onChange={(e) => set("altText", e.target.value)} className={input} />
          </label>
        </>
      )}
      <label className="block text-sm">
        <span className="text-stone-600">Call to action</span>
        <input value={b.callToAction} onChange={(e) => set("callToAction", e.target.value)} className={input} />
      </label>

      <div className="rounded-md border border-stone-200 p-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="hidden" name="override_theme" value="off" />
          <input type="checkbox" name="override_theme" value="on" checked={override} onChange={(e) => setOverride(e.target.checked)} />
          <span className="font-medium">Override theme for this asset</span>
        </label>
        <p className="mt-1 text-xs text-stone-500">
          {brand.enforce_brand_theme_by_default ? "Your Brand Kit is applied by default." : "Brand theme enforcement is off in your Brand Kit."} Compliance text always stays readable.
        </p>
        {override && (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(["color_primary", "color_accent", "color_surface", "color_text"] as const).map((k) => (
              <label key={k} className="text-xs text-stone-600">
                {k.replace("color_", "")}
                <input type="color" name={k} defaultValue={(themeOverride?.[k] as string) ?? brand[k]} className="mt-1 block h-8 w-full" />
              </label>
            ))}
          </div>
        )}
      </div>

      <button disabled={pending} className="rounded-md bg-stone-900 px-4 py-2 text-sm text-white disabled:opacity-60">
        {pending ? "Saving and re-checking…" : "Save and re-check compliance"}
      </button>
      {s.message && <p className={`text-sm ${s.ok ? "text-green-700" : "text-red-700"}`}>{s.message}</p>}
    </form>
  );
}
