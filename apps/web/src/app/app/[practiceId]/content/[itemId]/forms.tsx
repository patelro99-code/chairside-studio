"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { isDocumentFormat, type ContentBody, type ContentFormat, type ThemeOverride } from "@chairside/content";
import { pictureTextField, sameDraft } from "@/lib/content/draft-text";
import { useReportUnsaved, useUnsavedEdits } from "../unsaved-edits";
import { approveContent, attachLink, saveContent, type ContentState } from "../actions";

const initial: ContentState = { ok: false, message: null };

export function ApproveButton({ practiceId, itemId, seen, disabled }: { practiceId: string; itemId: string; /** Fingerprint of the draft on this page. Only that draft can be approved. */ seen: string; disabled: boolean }) {
  const router = useRouter();
  const unsaved = useUnsavedEdits();
  const [msg, setMsg] = useState<ContentState | null>(null);
  const [pending, start] = useTransition();
  return (
    <div>
      <button
        type="button"
        disabled={disabled || unsaved || pending}
        aria-describedby={unsaved ? "approve-why" : undefined}
        onClick={() => start(async () => { setMsg(await approveContent(practiceId, itemId, seen)); router.refresh(); })}
        className="min-h-11 rounded-md bg-brand px-6 py-2 text-sm font-medium text-white disabled:opacity-40"
      >
        {pending ? "Approving…" : "Approve"}
      </button>
      {unsaved && <p id="approve-why" role="status" className="mt-2 text-sm text-slate">You have changes that aren&apos;t saved. Save them first, then approve what you see.</p>}
      {msg?.message && <p role="status" className={`mt-2 text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.message}</p>}
    </div>
  );
}

export function CopyCaption({ caption }: { caption: string }) {
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => navigator.clipboard.writeText(caption).then(() => setMsg("Caption copied."), () => setMsg("Couldn't copy it. Select the caption above and copy it yourself."))}
        className="min-h-11 rounded-md border border-stone-300 px-4 py-2 text-sm"
      >
        Copy caption
      </button>
      <span role="status" className="text-sm text-slate">{msg}</span>
    </>
  );
}

/** A text box as tall as its words, so nothing is hidden below the edge. */
function GrowingText({ value, onChange, className, minRows = 2 }: { value: string; onChange: (v: string) => void; className: string; minRows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + 4}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [value]);
  const rows = Math.max(minRows, value.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 70)), 1));
  return <textarea ref={ref} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} className={className} />;
}

export function LinkForm({ practiceId, itemId }: { practiceId: string; itemId: string }) {
  const [s, action, pending] = useActionState(attachLink.bind(null, practiceId, itemId), initial);
  return (
    <form action={action} className="mt-2 space-y-2">
      <label className="block text-xs text-slate">
        Web address the link opens
        <input name="destination" required placeholder="https://your-practice.co.uk/implants" className="mt-1 w-full rounded-md border border-stone-300 px-2 py-1.5 text-xs" />
      </label>
      <button disabled={pending} className="rounded-md border border-stone-300 px-3 py-1.5 text-xs">
        Create short link + QR
      </button>
      {s.message && <p className={`text-xs ${s.ok ? "text-green-700" : "text-red-700"}`}>{s.message}</p>}
    </form>
  );
}

const COLOURS = ["color_primary", "color_accent", "color_surface", "color_text"] as const;

export function ContentEditor({
  practiceId,
  itemId,
  body,
  format,
  overrideTheme,
  themeOverride,
  brand,
  approved = false,
}: {
  practiceId: string;
  itemId: string;
  body: ContentBody;
  format: ContentFormat;
  overrideTheme: boolean;
  themeOverride: ThemeOverride | null;
  brand: { color_primary: string; color_accent: string; color_surface: string; color_text: string; enforce_brand_theme_by_default: boolean };
  approved?: boolean;
}) {
  const router = useRouter();
  const [b, setB] = useState<ContentBody>(body);
  const [override, setOverride] = useState(overrideTheme);
  const savedColours = Object.fromEntries(COLOURS.map((k) => [k, (themeOverride?.[k] as string | undefined) ?? brand[k]])) as Record<(typeof COLOURS)[number], string>;
  const [colours, setColours] = useState(savedColours);
  const [s, action, pending] = useActionState(async (prev: ContentState, fd: FormData) => {
    const r = await saveContent(practiceId, itemId, prev, fd);
    // Show the words as they were really saved (too-long text is cut, for example), unless more has been typed since.
    if (r.saved) setB((now) => (sameDraft(now, b) ? r.saved! : now));
    router.refresh();
    return r;
  }, initial);
  // What's on screen is compared with what's saved, so approval can't be given to words nobody has seen.
  const dirty = !sameDraft(b, body) || override !== overrideTheme || (override && COLOURS.some((k) => colours[k].toLowerCase() !== savedColours[k].toLowerCase()));
  useReportUnsaved(dirty || pending);
  const drawn = pictureTextField(format, b);
  const isVideo = format === "reel" || format === "tv_video";
  const timed = isVideo || format === "story";
  const setPictureText = (v: string) => drawn && set(drawn.list, b[drawn.list].map((x, j) => (j === drawn.index ? { ...x, body: v } : x)) as never);
  const set = <K extends keyof ContentBody>(k: K, v: ContentBody[K]) => setB((x) => ({ ...x, [k]: v }));
  const input = "w-full rounded-md border border-stone-300 px-2 py-1.5 text-sm";

  return (
    <form action={action} className="space-y-5 rounded-lg border border-stone-200 bg-white p-5">
      <input type="hidden" name="body" value={JSON.stringify(b)} />
      <h2 className="font-semibold">Edit text</h2>
      <label className="block text-sm">
        <span className="text-slate">Title</span>
        <input value={b.title} onChange={(e) => set("title", e.target.value)} className={input} />
      </label>
      <label className="block text-sm">
        <span className="text-slate">Hook</span>
        <input value={b.hook} onChange={(e) => set("hook", e.target.value)} className={input} />
      </label>
      {drawn && (
        <label className="block text-sm">
          <span className="text-slate">Text on the picture</span>
          <GrowingText value={b[drawn.list][drawn.index].body} onChange={setPictureText} className={input} />
        </label>
      )}
      {b.frames.length > 0 && (
        <div className="space-y-3">
          <p className="text-sm text-slate">{isVideo ? "Scenes" : "Slides"}</p>
          {b.frames.map((f, i) => (
            <fieldset key={i} className="rounded-md bg-stone-50 p-3">
              <legend className="text-sm font-medium">
                {isVideo ? "Scene" : "Slide"} {i + 1} of {b.frames.length}
              </legend>
              <div className={`grid gap-2 ${timed ? "sm:grid-cols-[1fr_2fr_90px]" : "sm:grid-cols-[1fr_2fr]"}`}>
                <label className="block text-xs text-slate">
                  Heading
                  <input value={f.heading} onChange={(e) => set("frames", b.frames.map((x, j) => (j === i ? { ...x, heading: e.target.value } : x)))} className={input} />
                </label>
                {!(drawn?.list === "frames" && drawn.index === i) && (
                  <label className="block text-xs text-slate">
                    Text
                    <GrowingText value={f.body} onChange={(v) => set("frames", b.frames.map((x, j) => (j === i ? { ...x, body: v } : x)))} className={input} />
                  </label>
                )}
                {timed && (
                  <label className="block text-xs text-slate">
                    Seconds on screen
                    <input type="number" min={2} max={15} value={f.seconds ?? 5} onChange={(e) => set("frames", b.frames.map((x, j) => (j === i ? { ...x, seconds: Number(e.target.value) } : x)))} className={input} />
                  </label>
                )}
              </div>
            </fieldset>
          ))}
        </div>
      )}
      {b.sections.length > 0 && isDocumentFormat(format) && (
        <div className="space-y-3">
          <p className="text-sm text-slate">Sections</p>
          {b.sections.map((sct, i) => (
            <fieldset key={i} className="space-y-2 rounded-md bg-stone-50 p-3">
              <legend className="text-sm font-medium">
                Section {i + 1} of {b.sections.length}
              </legend>
              <label className="block text-xs text-slate">
                Heading
                <input value={sct.heading} onChange={(e) => set("sections", b.sections.map((x, j) => (j === i ? { ...x, heading: e.target.value } : x)))} className={input} />
              </label>
              <label className="block text-xs text-slate">
                Text
                <GrowingText minRows={4} value={sct.body} onChange={(v) => set("sections", b.sections.map((x, j) => (j === i ? { ...x, body: v } : x)))} className={input} />
              </label>
            </fieldset>
          ))}
        </div>
      )}
      {!isDocumentFormat(format) && format !== "tv_video" && (
        <>
          <label className="block text-sm">
            <span className="text-slate">Caption</span>
            <GrowingText minRows={6} value={b.caption} onChange={(v) => set("caption", v)} className={input} />
          </label>
          <label className="block text-sm">
            <span className="text-slate">Hashtags</span>
            <input value={b.hashtags.join(" ")} onChange={(e) => set("hashtags", e.target.value.split(/\s+/).filter(Boolean))} className={input} />
          </label>
          <label className="block text-sm">
            <span className="text-slate">Alt text (accessibility)</span>
            <input value={b.altText} onChange={(e) => set("altText", e.target.value)} className={input} />
          </label>
        </>
      )}
      <label className="block text-sm">
        <span className="text-slate">Call to action</span>
        <input value={b.callToAction} onChange={(e) => set("callToAction", e.target.value)} className={input} />
      </label>

      <div className="rounded-md border border-stone-200 p-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="hidden" name="override_theme" value="off" />
          <input type="checkbox" name="override_theme" value="on" checked={override} onChange={(e) => setOverride(e.target.checked)} />
          <span className="font-medium">Override theme for this asset</span>
        </label>
        <p className="mt-1 text-xs text-slate/80">
          {brand.enforce_brand_theme_by_default ? "Your Brand Kit is applied by default." : "Brand theme enforcement is off in your Brand Kit."} Compliance text always stays readable.
        </p>
        {override && (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {COLOURS.map((k) => (
              <label key={k} className="text-xs text-slate">
                {k.replace("color_", "")}
                <input type="color" name={k} value={colours[k]} onChange={(e) => setColours((c) => ({ ...c, [k]: e.target.value }))} className="mt-1 block h-8 w-full" />
              </label>
            ))}
          </div>
        )}
      </div>

      <button disabled={pending} className="rounded-md bg-stone-900 px-4 py-2 text-sm text-white disabled:opacity-60">
        {pending ? "Saving and re-checking…" : "Save and check again"}
      </button>
      {approved && <p className="text-sm text-slate">This design is approved. If you save a change, it goes back to draft and needs approving again.</p>}
      {s.message && <p role="status" className={`text-sm ${s.ok ? "text-green-700" : "text-red-700"}`}>{s.message}</p>}
    </form>
  );
}
