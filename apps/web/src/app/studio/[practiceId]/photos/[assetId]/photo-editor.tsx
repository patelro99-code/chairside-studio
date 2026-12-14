"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { AI_EDITS, clampLook, type Look, NEUTRAL, PRESETS } from "@chairside/content/look";
import { type Framing, NO_FRAMING, renderPhoto } from "@/lib/photo/render";
import type { EditableAsset } from "@/lib/photo-edits";
import { aiEditAction, animateAction, generatedStatusAction, resetAction, saveLookAction } from "../actions";

type Tab = "frame" | "light" | "ai" | "motion";
type Quota = { on: boolean; limit: number; used: number };

const ASPECTS: Array<[string, number | null]> = [
  ["Original", null],
  ["Square", 1],
  ["Post 4:5", 4 / 5],
  ["Story 9:16", 9 / 16],
  ["TV 16:9", 16 / 9],
];

const SLIDERS: Array<[keyof Look, string, number, number]> = [
  ["exposure", "Exposure", -1, 1],
  ["contrast", "Contrast", -1, 1],
  ["saturation", "Colour", -1, 1],
  ["warmth", "Warmth", -1, 1],
  ["vignette", "Vignette", 0, 1],
  ["sharpen", "Sharpen", 0, 1],
];

export function PhotoEditor({ practiceId, asset, baseSrc, originalSrc, ai }: { practiceId: string; asset: EditableAsset; baseSrc: string; originalSrc: string; ai: { edit: Quota; video: Quota } }) {
  const router = useRouter();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [orig, setOrig] = useState<HTMLImageElement | null>(null);
  const [tab, setTab] = useState<Tab>("light");
  const [look, setLook] = useState<Look>(asset.look ?? NEUTRAL);
  const [framing, setFraming] = useState<Framing>(NO_FRAMING);
  const [compare, setCompare] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [version, setVersion] = useState(0);

  // Load the editing base (AI-edited photo if any) and the untouched framed photo for comparison.
  useEffect(() => {
    let live = true;
    const load = (src: string) =>
      new Promise<HTMLImageElement>((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = `${src}?v=${version}`;
      });
    Promise.all([load(baseSrc), load(originalSrc)])
      .then(([b, o]) => {
        if (live) {
          setImg(b);
          setOrig(o);
        }
      })
      .catch(() => live && setNote({ ok: false, text: "This photo couldn't be loaded." }));
    return () => {
      live = false;
    };
  }, [baseSrc, originalSrc, version]);

  const paint = useCallback(() => {
    const c = canvas.current;
    const source = compare ? orig : img;
    if (!c || !source) return;
    renderPhoto(c, source, framing, compare ? NEUTRAL : { ...look, sharpen: 0 }, 1400);
  }, [img, orig, framing, look, compare]);
  useEffect(paint, [paint]);

  function run(fn: () => Promise<{ ok: boolean; message: string }>, after?: () => void) {
    setNote(null);
    start(async () => {
      const r = await fn();
      setNote({ ok: r.ok, text: r.message });
      if (r.ok) after?.();
    });
  }

  async function save() {
    if (!img) return;
    const c = document.createElement("canvas");
    renderPhoto(c, img, framing, look, 2400);
    const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/jpeg", 0.92));
    const fd = new FormData();
    fd.set("image", blob, "photo.jpg");
    fd.set("look", JSON.stringify(look));
    fd.set("framing", JSON.stringify(framing));
    run(() => saveLookAction(practiceId, asset.id, fd), () => router.refresh());
  }

  return (
    <main className="mx-auto max-w-7xl px-5 pb-24 pt-6 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`/studio/${practiceId}/photos`} className="text-sm text-stone-600 hover:text-ink">
          All photos
        </Link>
        <div className="flex items-center gap-2">
          <button
            onPointerDown={() => setCompare(true)}
            onPointerUp={() => setCompare(false)}
            onPointerLeave={() => setCompare(false)}
            onKeyDown={(e) => e.key === " " && setCompare(true)}
            onKeyUp={() => setCompare(false)}
            className="rounded-full bg-white px-4 py-2 text-sm ring-1 ring-line"
          >
            Hold to compare
          </button>
          <button
            onClick={() =>
              run(() => resetAction(practiceId, asset.id), () => {
                setLook(NEUTRAL);
                setFraming(NO_FRAMING);
                setVersion((v) => v + 1);
              })
            }
            disabled={pending}
            className="rounded-full px-4 py-2 text-sm text-stone-600 ring-1 ring-line hover:text-ink"
          >
            Reset to original
          </button>
          <button onClick={save} disabled={pending || !img} className="rounded-full bg-accent px-6 py-2.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-40">
            {pending ? "Working…" : "Save"}
          </button>
        </div>
      </div>

      <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid min-h-[60vh] place-items-center rounded-[2rem] bg-ink/95 p-4">
          <canvas ref={canvas} className="max-h-[75vh] max-w-full rounded-lg" aria-label="Photo preview" />
        </div>

        <aside>
          <div role="tablist" className="grid grid-cols-4 rounded-full bg-white p-1 text-sm ring-1 ring-line">
            {(
              [
                ["frame", "Crop"],
                ["light", "Light"],
                ["ai", "AI edit"],
                ["motion", "Animate"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-full py-2 font-medium ${tab === k ? "bg-ink text-white" : "text-stone-600 hover:text-ink"}`}>
                {label}
              </button>
            ))}
          </div>

          {note && <p className={`mt-4 rounded-xl px-3 py-2 text-sm ${note.ok ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-800"}`}>{note.text}</p>}

          {tab === "frame" && (
            <div className="mt-6 space-y-5 text-sm">
              <div className="flex flex-wrap gap-2">
                {ASPECTS.map(([label, a]) => (
                  <button key={label} onClick={() => setFraming((f) => ({ ...f, aspect: a, panX: 0, panY: 0 }))} aria-pressed={framing.aspect === a} className={`rounded-full px-3 py-1.5 ring-1 ${framing.aspect === a ? "bg-ink text-white ring-ink" : "bg-white ring-line"}`}>
                    {label}
                  </button>
                ))}
              </div>
              <Slider label="Zoom" min={1} max={3} step={0.01} value={framing.zoom} onChange={(v) => setFraming((f) => ({ ...f, zoom: v }))} format={(v) => `${Math.round(v * 100)}%`} />
              <Slider label="Left / right" min={-1} max={1} step={0.01} value={framing.panX} onChange={(v) => setFraming((f) => ({ ...f, panX: v }))} />
              <Slider label="Up / down" min={-1} max={1} step={0.01} value={framing.panY} onChange={(v) => setFraming((f) => ({ ...f, panY: v }))} />
              <div className="flex gap-2">
                <button onClick={() => setFraming((f) => ({ ...f, rotate: ((f.rotate + 90) % 360) as Framing["rotate"] }))} className="rounded-full bg-white px-4 py-2 ring-1 ring-line">
                  Rotate
                </button>
                <button onClick={() => setFraming((f) => ({ ...f, flip: !f.flip }))} className="rounded-full bg-white px-4 py-2 ring-1 ring-line">
                  Flip
                </button>
              </div>
            </div>
          )}

          {tab === "light" && (
            <div className="mt-6 space-y-5 text-sm">
              <div className="grid grid-cols-4 gap-2">
                {Object.entries(PRESETS).map(([k, p]) => (
                  <button key={k} onClick={() => setLook(p.look)} className={`rounded-xl px-2 py-2 text-center text-xs ring-1 ${JSON.stringify(look) === JSON.stringify(p.look) ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:ring-stone-400"}`}>
                    {p.label}
                  </button>
                ))}
              </div>
              {SLIDERS.map(([k, label, min, max]) => (
                <Slider key={k} label={label} min={min} max={max} step={0.01} value={look[k] as number} onChange={(v) => setLook((l) => clampLook({ ...l, [k]: v }))} format={(v) => `${v > 0 ? "+" : ""}${Math.round(v * 100)}`} />
              ))}
              <p className="text-xs text-stone-500">Sharpen shows in the saved photo. Light and colour change the whole photo only; nothing targets faces or teeth.</p>
            </div>
          )}

          {tab === "ai" && <AiEditPanel practiceId={practiceId} assetId={asset.id} quota={ai.edit} pending={pending} run={run} onDone={() => setVersion((v) => v + 1)} />}
          {tab === "motion" && <AnimatePanel practiceId={practiceId} assetId={asset.id} quota={ai.video} />}
        </aside>
      </div>
    </main>
  );
}

function AiEditPanel({ practiceId, assetId, quota, pending, run, onDone }: { practiceId: string; assetId: string; quota: Quota; pending: boolean; run: (fn: () => Promise<{ ok: boolean; message: string }>, after?: () => void) => void; onDone: () => void }) {
  const [custom, setCustom] = useState("");
  if (quota.limit === 0) return <Upsell what="AI photo editing" />;
  if (!quota.on) return <Off what="AI photo editing" detail="It's ready to go once the owner switches it on in Automations & keys." />;
  const left = quota.limit - quota.used;
  return (
    <div className="mt-6 space-y-4 text-sm">
      <p className="text-stone-600">Change the room, the background or the light. People&apos;s faces, teeth and skin are never changed.</p>
      <div className="grid grid-cols-2 gap-2">
        {Object.entries(AI_EDITS).map(([k, e]) => (
          <button key={k} disabled={pending || left <= 0} onClick={() => run(() => aiEditAction(practiceId, assetId, k, null), onDone)} className="rounded-xl bg-white px-3 py-2.5 text-left ring-1 ring-line hover:ring-stone-400 disabled:opacity-40">
            {e.label}
          </button>
        ))}
      </div>
      <label className="block">
        <span className="mb-1 block text-stone-600">Or describe it</span>
        <textarea value={custom} onChange={(e) => setCustom(e.target.value)} rows={2} maxLength={400} placeholder="Add a vase of white flowers on the reception desk" className="w-full px-3 py-2" />
      </label>
      <button disabled={pending || !custom.trim() || left <= 0} onClick={() => run(() => aiEditAction(practiceId, assetId, null, custom), onDone)} className="w-full rounded-full bg-ink px-5 py-2.5 font-medium text-white disabled:opacity-40">
        {pending ? "Editing…" : "Edit with AI"}
      </button>
      <p className="text-xs text-stone-500">{left} of {quota.limit} AI edits left this month.</p>
    </div>
  );
}

function AnimatePanel({ practiceId, assetId, quota }: { practiceId: string; assetId: string; quota: Quota }) {
  const [prompt, setPrompt] = useState("Slow camera push-in, soft daylight");
  const [portrait, setPortrait] = useState(true);
  const [job, setJob] = useState<{ id: string; status: string; url?: string; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!job || job.status !== "pending") return;
    const t = setInterval(async () => {
      const r = await generatedStatusAction(practiceId, job.id);
      if (r.status !== "pending") setJob({ id: job.id, ...r });
    }, 6000);
    return () => clearInterval(t);
  }, [job, practiceId]);

  if (quota.limit === 0) return <Upsell what="Photo to video" />;
  if (!quota.on) return <Off what="Photo to video" detail="It's ready once the owner adds a Runway key in Automations & keys." />;
  return (
    <div className="mt-6 space-y-4 text-sm">
      <p className="text-stone-600">Turn this photo into a 5-second moving clip for Reels and Stories.</p>
      <label className="block">
        <span className="mb-1 block text-stone-600">Movement</span>
        <input value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={300} className="w-full px-3 py-2" />
      </label>
      <div className="flex gap-2">
        {(
          [
            [true, "Tall 9:16"],
            [false, "Wide 16:9"],
          ] as const
        ).map(([v, l]) => (
          <button key={l} onClick={() => setPortrait(v)} aria-pressed={portrait === v} className={`rounded-full px-3 py-1.5 ring-1 ${portrait === v ? "bg-ink text-white ring-ink" : "bg-white ring-line"}`}>
            {l}
          </button>
        ))}
      </div>
      <button
        disabled={busy || job?.status === "pending" || quota.used >= quota.limit}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const r = await animateAction(practiceId, assetId, prompt, portrait);
          setBusy(false);
          if (r.ok && r.id) setJob({ id: r.id, status: "pending" });
          else setError(r.message);
        }}
        className="w-full rounded-full bg-ink px-5 py-2.5 font-medium text-white disabled:opacity-40"
      >
        {job?.status === "pending" ? "Making your clip…" : "Make clip"}
      </button>
      {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-rose-800">{error}</p>}
      {job?.status === "failed" && <p className="rounded-xl bg-rose-50 px-3 py-2 text-rose-800">{job.error ?? "The clip couldn't be made."}</p>}
      {job?.status === "ready" && job.url && (
        <div>
          <video src={job.url} controls playsInline className="w-full rounded-2xl bg-ink" />
          <a href={job.url} download="arc-clip.mp4" className="mt-3 block rounded-full bg-accent px-5 py-2.5 text-center font-semibold text-white">
            Download clip
          </a>
          <p className="mt-2 text-xs text-stone-500">Drop it into the Video studio to add your words, captions and closing card.</p>
        </div>
      )}
      <p className="text-xs text-stone-500">{quota.limit - quota.used} of {quota.limit} clips left this month.</p>
    </div>
  );
}

function Upsell({ what }: { what: string }) {
  return <p className="mt-6 rounded-2xl bg-white p-4 text-sm text-stone-600 ring-1 ring-line">{what} is part of Studio Pro. Ask the practice owner to upgrade in Settings.</p>;
}
function Off({ what, detail }: { what: string; detail: string }) {
  return (
    <p className="mt-6 rounded-2xl bg-white p-4 text-sm text-stone-600 ring-1 ring-line">
      {what} isn&apos;t switched on yet. {detail}
    </p>
  );
}

function Slider({ label, min, max, step, value, onChange, format }: { label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  return (
    <label className="block">
      <span className="flex justify-between">
        <span>{label}</span>
        <span className="tabular-nums text-stone-500">{format ? format(value) : value.toFixed(2)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} onDoubleClick={() => onChange(min < 0 ? 0 : min)} className="mt-2 w-full accent-[var(--color-accent)]" />
    </label>
  );
}
