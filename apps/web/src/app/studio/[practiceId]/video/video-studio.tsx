"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clampLook, type Look, NEUTRAL, PRESETS } from "@chairside/content/look";
import { type Brand, drawEditFrame, drawShotsFrame, loadImage, recordCanvas, type Recording, sha256Hex } from "@/lib/video/compose";
import { newConsentProblem, ukToday } from "@/lib/consent-date";
import { takePendingVideo } from "@/lib/video/pending";
import { autoShots, type Caption, channelForLayout, chunkCaptions, INTRO_SECONDS, LAYOUT_SIZE, type Layout, mapCaptions, sequencePhase, sequenceSeconds, totalSeconds } from "@/lib/video/timeline";
import type { TestimonialCase, VideoBrand } from "@/lib/testimonials";
import { timedCaptions } from "@chairside/content/broll";
import { captionClipsAction, generatedStatusAction, voiceoverAction } from "../photos/actions";
import { approveVideoExport, checkWordsAction } from "./actions";

export interface DesignChoice {
  id: string;
  label: string;
  approved: boolean;
  landscape: boolean;
  frames: string[];
  thumb: string;
  name: string;
  script: string;
}

type Mode = "clips" | "design";

function useBrand(b: VideoBrand): Brand | null {
  const [brand, setBrand] = useState<Brand | null>(null);
  useEffect(() => {
    let live = true;
    const base: Brand = { practiceName: b.practiceName, primary: b.primary, accent: b.accent, disclosure: b.disclosure, cta: "Book a consultation", contact: b.contact, logo: null };
    if (!b.logoDataUrl) setBrand(base);
    else
      loadImage(b.logoDataUrl)
        .then((logo) => live && setBrand({ ...base, logo }))
        .catch(() => live && setBrand(base));
    return () => {
      live = false;
    };
  }, [b]);
  return brand;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const safe = (s: string) => s.replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "-").slice(0, 40) || "video";
const uid = () => Math.random().toString(36).slice(2, 10);

interface VoiceQuota {
  on: boolean;
  limit: number;
  used: number;
}

export function VideoStudio(props: { practiceId: string; brand: VideoBrand; cases: TestimonialCase[]; designs: DesignChoice[]; focus: string | null; canExportTestimonials: boolean; voice: VoiceQuota; aiVideo: VoiceQuota }) {
  const [mode, setMode] = useState<Mode>(props.focus ? "design" : "clips");
  const brand = useBrand(props.brand);
  return (
    <div className="mt-8">
      <div role="tablist" aria-label="What are you making?" className="inline-flex rounded-full bg-enamel p-1 ring-1 ring-line">
        {(
          [
            ["clips", "Edit video clips"],
            ["design", "Design to Reel"],
          ] as const
        ).map(([m, label]) => (
          <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`rounded-full px-5 py-2 text-sm font-medium ${mode === m ? "bg-ink text-surface" : "text-slate hover:text-ink"}`}>
            {label}
          </button>
        ))}
      </div>
      {!brand ? (
        <p className="mt-10 text-slate/80">Loading your brand…</p>
      ) : mode === "clips" ? (
        <ClipEditor practiceId={props.practiceId} brand={brand} cases={props.cases} canExportTestimonials={props.canExportTestimonials} />
      ) : (
        <DesignMaker practiceId={props.practiceId} designs={props.designs} focus={props.focus} brand={brand} voice={props.voice} aiVideo={props.aiVideo} />
      )}
    </div>
  );
}

/* ---------------- Clip editor (testimonials, team, practice) ---------------- */

interface Clip {
  id: string;
  file: File;
  url: string;
  duration: number;
  start: number;
  end: number;
}

function ClipEditor({ practiceId, brand, cases, canExportTestimonials }: { practiceId: string; brand: Brand; cases: TestimonialCase[]; canExportTestimonials: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videos = useRef<Map<string, HTMLVideoElement>>(new Map());
  const audio = useRef<{ ctx: AudioContext; dest: MediaStreamAudioDestinationNode; wired: Set<string> } | null>(null);
  const raf = useRef<number | null>(null);
  const [clips, setClips] = useState<Clip[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout>("portrait");
  const [look, setLook] = useState<Look>(NEUTRAL);
  const [fill, setFill] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [treatment, setTreatment] = useState("");
  const [quote, setQuote] = useState("");
  const [title, setTitle] = useState("");
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [capBusy, setCapBusy] = useState<string | null>(null);
  const [subject, setSubject] = useState<"patient" | "team" | "nobody">("patient");
  const [caseId, setCaseId] = useState("");
  const [signedOn, setSignedOn] = useState("");
  const [alsoChannels, setAlsoChannels] = useState<string[]>([]);
  const [consentDoc, setConsentDoc] = useState<{ name: string; sha: string } | null>(null);
  const [consentAgreed, setConsentAgreed] = useState(false);
  const [genuine, setGenuine] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [issues, setIssues] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ href: string; name: string; ext: string } | null>(null);

  const size = LAYOUT_SIZE[layout];
  const spans = useMemo(() => clips.map((c) => ({ start: c.start, end: c.end })), [clips]);
  const seconds = sequenceSeconds(spans);
  const selected = clips.find((c) => c.id === sel) ?? clips[0] ?? null;
  const autoTitle = subject === "patient" && firstName.trim() ? `${firstName.trim()}'s ${treatment.trim() || "smile"} story` : brand.practiceName;
  const text = useMemo(() => ({ firstName: firstName.trim(), treatment: treatment.trim(), quote, title: title.trim() || autoTitle }), [firstName, treatment, quote, title, autoTitle]);
  const chosen = cases.find((c) => c.id === caseId) ?? null;
  const channel = channelForLayout(layout);
  const newPatient = subject === "patient" && !caseId;
  const consentBlock =
    subject !== "patient" ? null : newPatient ? newConsentProblem({ firstName, signedOn, agreed: consentAgreed }) : !chosen ? "Choose the patient this testimonial belongs to." : channel === "social" ? chosen.social : chosen.inPractice;

  useEffect(() => () => clips.forEach((c) => URL.revokeObjectURL(c.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  // A video dropped on the Studio home arrives here.
  useEffect(() => {
    const f = takePendingVideo();
    if (f) addFiles([f]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Same language checks as every design, across every word that will be on screen.
  const words = [quote, title, treatment, ...captions.map((c) => c.text)].join(" ").trim();
  useEffect(() => {
    if (!words) return setIssues([]);
    const h = setTimeout(() => checkWordsAction(practiceId, words, subject === "patient").then(setIssues).catch(() => {}), 500);
    return () => clearTimeout(h);
  }, [words, practiceId]);

  const orderedVideos = useCallback(() => clips.map((c) => videos.current.get(c.id)!).filter(Boolean), [clips]);

  const paint = useCallback(
    (t: number) => {
      const c = canvasRef.current;
      const vs = orderedVideos();
      if (!c || !vs.length) return;
      const ctx = c.getContext("2d");
      if (ctx) drawEditFrame(ctx, c.width, c.height, t, { videos: vs, clips: spans, brand, text, look, fill, captions });
    },
    [orderedVideos, spans, brand, text, look, fill, captions],
  );

  const sync = useCallback(
    (t: number) => {
      const ph = sequencePhase(t, spans);
      clips.forEach((c, i) => {
        const v = videos.current.get(c.id);
        if (!v) return;
        if (ph.kind === "clip" && ph.index === i) {
          if (Math.abs(v.currentTime - ph.clipTime) > 0.35) v.currentTime = ph.clipTime;
          if (v.paused) void v.play().catch(() => {});
        } else if (!v.paused) v.pause();
      });
    },
    [clips, spans],
  );

  useEffect(() => {
    if (!playing) paint(INTRO_SECONDS + 0.8);
  }, [paint, playing, layout]);

  function addFiles(files: File[]) {
    const vids = files.filter((f) => f.type.startsWith("video/"));
    if (!vids.length) return setError("Choose a video file (MP4 or MOV from a phone works best).");
    setError(null);
    setResult(null);
    const added = vids.map((file) => ({ id: uid(), file, url: URL.createObjectURL(file), duration: 0, start: 0, end: 0 }));
    setClips((cs) => [...cs, ...added]);
    setSel(added[0].id);
  }

  function onLoaded(id: string) {
    const v = videos.current.get(id)!;
    const d = Number.isFinite(v.duration) ? v.duration : 60;
    setClips((cs) => {
      const next = cs.map((c) => (c.id === id ? { ...c, duration: d, end: Math.min(d, 60) } : c));
      if (cs[0]?.id === id) setLayout(v.videoWidth > v.videoHeight * 1.2 ? "landscape" : "portrait");
      return next;
    });
    v.currentTime = Math.min(1, d / 3);
  }

  const update = (id: string, patch: Partial<Clip>) => setClips((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const move = (id: string, dir: -1 | 1) =>
    setClips((cs) => {
      const i = cs.findIndex((c) => c.id === id);
      const j = i + dir;
      if (j < 0 || j >= cs.length) return cs;
      const next = [...cs];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  const remove = (id: string) => {
    setClips((cs) => cs.filter((c) => c.id !== id));
    setCaptions([]);
  };

  function ensureAudio() {
    if (!audio.current) {
      const ctx = new AudioContext();
      audio.current = { ctx, dest: ctx.createMediaStreamDestination(), wired: new Set() };
    }
    const a = audio.current;
    for (const c of clips) {
      const v = videos.current.get(c.id);
      if (v && !a.wired.has(c.id)) {
        const src = a.ctx.createMediaElementSource(v);
        src.connect(a.ctx.destination);
        src.connect(a.dest);
        a.wired.add(c.id);
      }
    }
    return a;
  }

  function stopPreview() {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    videos.current.forEach((v) => v.pause());
    setPlaying(false);
  }

  async function preview() {
    if (playing) return stopPreview();
    if (!clips.length) return;
    await ensureAudio().ctx.resume();
    setPlaying(true);
    const t0 = performance.now();
    const loop = () => {
      const t = (performance.now() - t0) / 1000;
      if (t >= seconds) return stopPreview();
      sync(t);
      paint(t);
      raf.current = requestAnimationFrame(loop);
    };
    raf.current = requestAnimationFrame(loop);
  }

  async function makeCaptions() {
    setError(null);
    try {
      const { transcribeClip } = await import("@/lib/video/transcribe");
      const perClip = [];
      for (const [i, c] of clips.entries()) {
        perClip.push(await transcribeClip(c.file, c.start, c.end, null, (stage, p) => setCapBusy(`${stage}${p ? ` ${Math.round(p * 100)}%` : "…"}${clips.length > 1 ? ` (clip ${i + 1} of ${clips.length})` : ""}`)));
      }
      setCaptions(chunkCaptions(mapCaptions(perClip, spans)));
    } catch {
      setError("Captions couldn't be made in this browser. Try Chrome or Edge on a computer.");
    } finally {
      setCapBusy(null);
    }
  }

  async function exportVideo() {
    if (!clips.length || !canvasRef.current) return;
    stopPreview();
    setError(null);
    setResult(null);
    try {
      setBusy("Checking consent…");
      const shas = await Promise.all(clips.map((c) => sha256Hex(c.file)));
      const sourceSha256 = shas.length === 1 ? shas[0] : await sha256Hex(new Blob([shas.join("")]));
      const ok = await approveVideoExport(practiceId, {
        subject,
        caseId: subject === "patient" && caseId ? caseId : null,
        newPatient: newPatient ? { firstName: firstName.trim(), treatment: treatment.trim(), channels: [...new Set([channel, ...alsoChannels])], signedOn, documentSha256: consentDoc?.sha ?? null } : null,
        channel,
        layout,
        seconds,
        sourceSha256,
        genuine,
        words: [words, firstName].join(" "),
      });
      if (ok.caseId) setCaseId(ok.caseId);
      if (!ok.ok) throw new Error(ok.message);
      const a = ensureAudio();
      await a.ctx.resume();
      const first = videos.current.get(clips[0].id)!;
      first.currentTime = clips[0].start;
      await new Promise((r) => first.addEventListener("seeked", r, { once: true }));
      const rec: Recording = await recordCanvas({
        canvas: canvasRef.current,
        seconds,
        audio: a.dest.stream,
        tick: (t) => {
          sync(t);
          paint(t);
        },
        onProgress: (f) => setBusy(`Making your video… ${Math.round(f * 100)}%`),
      });
      videos.current.forEach((v) => v.pause());
      setResult({ href: URL.createObjectURL(rec.blob), name: `${safe(firstName || brand.practiceName)}-${subject === "patient" ? "testimonial" : "video"}-${layout}`, ext: rec.ext });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The video couldn't be made. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const ready = clips.length && clips.every((c) => c.duration > 0) && !consentBlock && genuine && issues.length === 0 && (subject !== "patient" || (firstName.trim() && canExportTestimonials));

  return (
    <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_27rem]">
      <div className="lg:sticky lg:top-24 lg:self-start">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            addFiles([...(e.dataTransfer.files ?? [])]);
          }}
          className={`relative mx-auto overflow-hidden rounded-2xl bg-ink transition ${dragging ? "ring-4 ring-accent" : ""} ${layout === "landscape" ? "w-full" : layout === "square" ? "max-w-md" : "max-w-xs"}`}
          style={{ aspectRatio: `${size.w} / ${size.h}` }}
        >
          <canvas ref={canvasRef} width={size.w} height={size.h} className="h-full w-full" aria-label="Video preview" />
          {!clips.length && (
            <label className="absolute inset-0 grid cursor-pointer place-items-center bg-ink p-8 text-center text-surface">
              <span>
                <span className="block font-display text-[1.9rem] font-normal">Drag videos here</span>
                <span className="mt-2 block text-sm text-surface/70">A patient testimonial, your team, or a tour of the practice. Add several clips to join them. Everything stays on this computer.</span>
                <span className="mt-6 inline-block rounded-full bg-enamel px-5 py-2.5 text-sm font-medium text-ink">Or choose files</span>
              </span>
              <input type="file" accept="video/*" multiple className="sr-only" onChange={(e) => addFiles([...(e.target.files ?? [])])} />
            </label>
          )}
        </div>
        {clips.map((c) => (
          <video
            key={c.id}
            ref={(el) => {
              if (el) videos.current.set(c.id, el);
              else videos.current.delete(c.id);
            }}
            src={c.url}
            onLoadedMetadata={() => onLoaded(c.id)}
            onSeeked={() => !playing && paint(INTRO_SECONDS + 0.8)}
            playsInline
            preload="auto"
            aria-hidden
            className="pointer-events-none absolute h-px w-px opacity-0"
          />
        ))}
        {clips.length > 0 && (
          <div className="mt-4 flex items-center justify-center gap-3">
            <button onClick={preview} disabled={Boolean(busy)} className="rounded-full bg-enamel px-5 py-2.5 text-sm font-medium ring-1 ring-line hover:ring-ink/30">
              {playing ? "Stop preview" : `Play preview (${fmt(seconds)})`}
            </button>
            <label className="cursor-pointer text-sm text-slate underline-offset-4 hover:underline">
              Add another clip
              <input type="file" accept="video/*" multiple className="sr-only" onChange={(e) => addFiles([...(e.target.files ?? [])])} />
            </label>
          </div>
        )}
      </div>

      <ol className="space-y-8">
        <Step n={1} title="Clips and trimming" done={clips.length > 0}>
          {clips.length ? (
            <div className="space-y-3 text-sm">
              <ul className="space-y-2">
                {clips.map((c, i) => (
                  <li key={c.id} className={`flex items-center gap-2 rounded-2xl px-3 py-2 ring-1 ${selected?.id === c.id ? "bg-enamel ring-ink" : "bg-enamel/60 ring-line"}`}>
                    <button onClick={() => setSel(c.id)} className="min-w-0 flex-1 truncate text-left">
                      {i + 1}. {c.file.name} <span className="text-slate/80">({fmt(c.end - c.start)})</span>
                    </button>
                    <button aria-label="Move earlier" onClick={() => move(c.id, -1)} className="px-1 text-slate/80 hover:text-ink">
                      ↑
                    </button>
                    <button aria-label="Move later" onClick={() => move(c.id, 1)} className="px-1 text-slate/80 hover:text-ink">
                      ↓
                    </button>
                    <button aria-label="Remove clip" onClick={() => remove(c.id)} className="px-1 text-slate/80 hover:text-bad">
                      ×
                    </button>
                  </li>
                ))}
              </ul>
              {selected && selected.duration > 0 && (
                <>
                  <RangeRow label="Starts at" value={selected.start} max={Math.max(0, selected.end - 1)} onChange={(x) => update(selected.id, { start: x })} />
                  <RangeRow label="Ends at" value={selected.end} min={selected.start + 1} max={selected.duration} onChange={(x) => update(selected.id, { end: x })} />
                </>
              )}
              <p className="text-slate/80">Total {fmt(seconds)} with the opening and closing cards. Reels work best at 20–45 seconds.</p>
            </div>
          ) : (
            <p className="text-sm text-slate/80">Add a video first.</p>
          )}
        </Step>

        <Step n={2} title="Look" done>
          <div className="grid grid-cols-4 gap-2 text-xs">
            {Object.entries(PRESETS).map(([k, p]) => (
              <button key={k} onClick={() => setLook(p.look)} className={`rounded-xl px-2 py-2 ring-1 ${JSON.stringify(look) === JSON.stringify(p.look) ? "bg-ink text-surface ring-ink" : "bg-enamel ring-line hover:ring-ink/30"}`}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            {(
              [
                ["exposure", "Exposure"],
                ["contrast", "Contrast"],
                ["warmth", "Warmth"],
                ["saturation", "Colour"],
                ["vignette", "Vignette"],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="block">
                <span className="flex justify-between">
                  <span>{label}</span>
                  <span className="tabular-nums text-slate/80">{Math.round((look[k] as number) * 100)}</span>
                </span>
                <input type="range" min={k === "vignette" ? 0 : -1} max={1} step={0.01} value={look[k] as number} onChange={(e) => setLook((l) => clampLook({ ...l, [k]: Number(e.target.value) }))} className="mt-1 w-full accent-[var(--color-accent)]" />
              </label>
            ))}
          </div>
          <label className="mt-4 flex items-start gap-3 text-sm">
            <input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} className="mt-1" />
            <span>
              Zoom to fill the screen
              <span className="block text-xs text-slate/80">Off shows the whole video over a soft blurred background.</span>
            </span>
          </label>
          <p className="mt-2 text-xs text-slate/80">Looks change light and colour across the whole frame. Faces and teeth are never retouched.</p>
        </Step>

        <Step n={3} title="Words and captions" done={Boolean(firstName.trim() || captions.length)}>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <Field label={subject === "patient" ? "Patient's first name" : "Name on screen (optional)"}>
              <input value={firstName} maxLength={30} onChange={(e) => setFirstName(e.target.value)} className="w-full px-3 py-2" placeholder={subject === "patient" ? "Sarah" : "Dr Patel"} />
            </Field>
            <Field label={subject === "patient" ? "Treatment" : "Role or subtitle"}>
              <input value={treatment} maxLength={40} onChange={(e) => setTreatment(e.target.value)} className="w-full px-3 py-2" placeholder={subject === "patient" ? "Invisalign" : "Principal dentist"} />
            </Field>
            <Field label="Quote on screen (optional)" wide>
              <textarea value={quote} maxLength={160} rows={2} onChange={(e) => setQuote(e.target.value)} className="w-full px-3 py-2" placeholder="I finally smile in photos again." />
            </Field>
            <Field label="Opening title" wide>
              <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} className="w-full px-3 py-2" placeholder={autoTitle} />
            </Field>
          </div>

          <div className="mt-5 rounded-2xl bg-enamel p-4 text-sm ring-1 ring-line">
            <div className="flex items-center justify-between gap-3">
              <span>
                <span className="block font-medium">Captions</span>
                <span className="block text-xs text-slate/80">Made on this computer. The audio isn&apos;t uploaded.</span>
              </span>
              <button onClick={makeCaptions} disabled={!clips.length || Boolean(capBusy) || clips.some((c) => !c.duration)} className="rounded-full bg-ink px-4 py-2 text-surface disabled:opacity-40">
                {captions.length ? "Redo" : "Add captions"}
              </button>
            </div>
            {capBusy && <p className="mt-3 text-slate">{capBusy}</p>}
            {captions.length > 0 && (
              <ul className="mt-3 max-h-64 space-y-2 overflow-y-auto pr-1">
                {captions.map((c, i) => (
                  <li key={i} className="grid grid-cols-[3rem_1fr_1.5rem] items-center gap-2">
                    <span className="tabular-nums text-xs text-slate/80">{fmt(c.start - INTRO_SECONDS)}</span>
                    <input value={c.text} onChange={(e) => setCaptions((cs) => cs.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} className="w-full px-2 py-1" />
                    <button aria-label="Remove caption" onClick={() => setCaptions((cs) => cs.filter((_, j) => j !== i))} className="text-slate/70 hover:text-bad">
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {captions.length > 0 && <p className="mt-2 text-xs text-slate/80">Fix any misheard words. Don&apos;t change what the patient meant.</p>}
          </div>
          {issues.map((m) => (
            <p key={m} className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {m}
            </p>
          ))}
        </Step>

        <Step n={4} title="Where it's going" done>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(LAYOUT_SIZE) as Layout[]).map((l) => (
              <button key={l} onClick={() => setLayout(l)} aria-pressed={layout === l} className={`rounded-2xl px-3 py-3 text-left text-sm ring-1 ${layout === l ? "bg-ink text-surface ring-ink" : "bg-enamel ring-line hover:ring-ink/30"}`}>
                <span className="block font-medium">{LAYOUT_SIZE[l].label.split(" ").slice(0, -1).join(" ")}</span>
                <span className={`block text-xs ${layout === l ? "text-surface/70" : "text-slate/80"}`}>{LAYOUT_SIZE[l].label.split(" ").at(-1)}</span>
              </button>
            ))}
          </div>
        </Step>

        <Step n={5} title="Who's in this video?" done={Boolean(result)}>
          <div role="radiogroup" className="grid grid-cols-3 gap-2 text-sm">
            {(
              [
                ["patient", "A patient"],
                ["team", "Me or my team"],
                ["nobody", "Nobody identifiable"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} role="radio" aria-checked={subject === k} onClick={() => setSubject(k)} className={`rounded-2xl px-3 py-2.5 text-left ring-1 ${subject === k ? "bg-ink text-surface ring-ink" : "bg-enamel ring-line hover:ring-ink/30"}`}>
                {label}
              </button>
            ))}
          </div>

          {subject === "patient" && (
            <div className="mt-4 space-y-3 rounded-2xl bg-enamel p-4 text-sm ring-1 ring-line">
              {cases.length > 0 && (
                <Field label="Patient">
                  <select value={caseId} onChange={(e) => setCaseId(e.target.value)} className="w-full px-3 py-2">
                    <option value="">New patient: record their consent here</option>
                    {cases.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                        {(channel === "social" ? c.social : c.inPractice) ? " (consent needed)" : ""}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {newPatient ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Consent signed on">
                      <input type="date" required value={signedOn} max={ukToday()} onChange={(e) => setSignedOn(e.target.value)} className="w-full px-3 py-2" />
                    </Field>
                    <Field label="Signed form (optional)">
                      <label className="flex cursor-pointer items-center justify-between rounded-xl bg-surface px-3 py-2 ring-1 ring-line">
                        <span className="truncate">{consentDoc?.name ?? "Add photo or PDF"}</span>
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          className="sr-only"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (f) setConsentDoc({ name: f.name, sha: await sha256Hex(f) });
                          }}
                        />
                      </label>
                    </Field>
                  </div>
                  <p className="text-xs text-slate/80">Only a fingerprint of the form is stored, as proof it existed. The form itself stays with you.</p>
                  <fieldset>
                    <legend className="text-slate">Their consent also covers</legend>
                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {(
                        [
                          ["web", "Website & Google"],
                          ["in_practice", "Waiting-room screens"],
                          ["email", "Newsletters"],
                        ] as const
                      )
                        .filter(([k]) => k !== channel)
                        .map(([k, label]) => (
                          <label key={k} className="flex items-center gap-2">
                            <input type="checkbox" checked={alsoChannels.includes(k)} onChange={(e) => setAlsoChannels((xs) => (e.target.checked ? [...xs, k] : xs.filter((x) => x !== k)))} />
                            {label}
                          </label>
                        ))}
                    </div>
                  </fieldset>
                  <label className="flex items-start gap-3">
                    <input type="checkbox" checked={consentAgreed} onChange={(e) => setConsentAgreed(e.target.checked)} className="mt-1" />
                    <span>
                      {firstName.trim() || "The patient"} signed consent to appear, face included, in our {channel === "social" ? "social media" : "waiting-room screens"}
                      {alsoChannels.length ? " and the places ticked above" : ""}.
                    </span>
                  </label>
                  {consentAgreed && firstName.trim() && consentBlock && <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">{consentBlock}</p>}
                </>
              ) : (
                consentBlock && <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">{consentBlock}</p>
              )}
              {!canExportTestimonials && <p className="text-slate/80">A clinician or the practice owner needs to export patient testimonials.</p>}
            </div>
          )}

          <label className="mt-4 flex items-start gap-3 text-sm">
            <input type="checkbox" checked={genuine} onChange={(e) => setGenuine(e.target.checked)} className="mt-1" />
            <span>
              {subject === "patient"
                ? "This is a genuine testimonial from this patient. I haven't paid for it or changed what they said, and it shows their real result."
                : subject === "team"
                  ? "Everyone shown agreed to appear in our marketing."
                  : "Nobody can be identified in this video."}
            </span>
          </label>
          <button onClick={exportVideo} disabled={!ready || Boolean(busy)} className="mt-5 w-full rounded-full bg-accent px-6 py-3.5 text-base font-semibold text-ink shadow-sm hover:brightness-110 disabled:opacity-40">
            {busy ?? "Make video"}
          </button>
          {busy?.startsWith("Making") && <p className="mt-2 text-center text-xs text-slate/80">Keep this tab open while it records in real time.</p>}
          {error && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
          {result && <Result href={result.href} name={result.name} ext={result.ext} landscape={layout === "landscape"} />}
        </Step>
      </ol>
    </div>
  );
}

/* ---------------- Design → Reel, with voiceover and music ---------------- */

function DesignMaker({ practiceId, designs, focus, brand, voice, aiVideo }: { practiceId: string; designs: DesignChoice[]; focus: string | null; brand: Brand; voice: VoiceQuota; aiVideo: VoiceQuota }) {
  const [pick, setPick] = useState<string | null>(focus && designs.some((d) => d.id === focus) ? focus : (designs[0]?.id ?? null));
  const d = designs.find((x) => x.id === pick) ?? null;
  const [script, setScript] = useState(d?.script ?? "");
  const [voUrl, setVoUrl] = useState<string | null>(null);
  const [music, setMusic] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [voIssue, setVoIssue] = useState<string | null>(null);
  const [result, setResult] = useState<{ href: string; name: string; ext: string; landscape: boolean } | null>(null);

  useEffect(() => {
    setScript(d?.script ?? "");
    setVoUrl(null);
  }, [d?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function makeVoice() {
    setVoIssue(null);
    setBusy("Recording the voiceover…");
    const r = await voiceoverAction(practiceId, d!.id);
    setBusy(null);
    if (r.ok && r.url) setVoUrl(r.url);
    else setVoIssue(r.message);
  }

  async function loadAudio(src: string): Promise<HTMLAudioElement> {
    const a = new Audio();
    a.crossOrigin = "anonymous";
    a.src = src;
    a.preload = "auto";
    await new Promise((res, rej) => {
      a.addEventListener("loadedmetadata", res, { once: true });
      a.addEventListener("error", rej, { once: true });
    });
    return a;
  }

  async function make() {
    if (!d) return;
    setError(null);
    setResult(null);
    const urls: string[] = [];
    try {
      setBusy("Loading designs…");
      const imgs = await Promise.all(d.frames.map(loadImage));
      const vo = voUrl ? await loadAudio(voUrl) : null;
      let mus: HTMLAudioElement | null = null;
      if (music) {
        const u = URL.createObjectURL(music);
        urls.push(u);
        mus = await loadAudio(u);
      }
      const per = Math.max(d.frames.length > 4 ? 2.6 : 3.4, vo ? (vo.duration + 0.8) / d.frames.length : 0);
      const shots = autoShots(d.frames, Math.min(8, per));
      const seconds = totalSeconds(shots);
      const { w, h } = d.landscape ? LAYOUT_SIZE.landscape : LAYOUT_SIZE.portrait;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      let stream: MediaStream | null = null;
      let actx: AudioContext | null = null;
      if (vo || mus) {
        actx = new AudioContext();
        const dest = actx.createMediaStreamDestination();
        if (vo) actx.createMediaElementSource(vo).connect(dest);
        if (mus) {
          const g = actx.createGain();
          g.gain.value = vo ? 0.15 : 0.6;
          actx.createMediaElementSource(mus).connect(g).connect(dest);
        }
        stream = dest.stream;
        await actx.resume();
      }
      let started = false;
      const rec = await recordCanvas({
        canvas,
        seconds,
        audio: stream,
        tick: (t) => {
          if (!started) {
            started = true;
            void vo?.play();
            void mus?.play();
          }
          if (mus && t > seconds - 1.5) mus.volume = Math.max(0, (seconds - t) / 1.5);
          drawShotsFrame(ctx, w, h, shots, imgs, brand, t);
        },
        onProgress: (f) => setBusy(`Making your video… ${Math.round(f * 100)}%`),
      });
      vo?.pause();
      mus?.pause();
      void actx?.close();
      setResult({ href: URL.createObjectURL(rec.blob), name: `${safe(d.name)}${d.approved ? "" : "-DRAFT"}`, ext: rec.ext, landscape: d.landscape });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The video couldn't be made. Try again.");
    } finally {
      urls.forEach((u) => URL.revokeObjectURL(u));
      setBusy(null);
    }
  }

  if (!designs.length) return <p className="mt-10 max-w-md text-slate">Make a carousel, Reel or story in the Studio first, then come back to turn it into a video.</p>;

  return (
    <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {designs.map((x) => (
          <li key={x.id}>
            <button onClick={() => setPick(x.id)} aria-pressed={pick === x.id} className="group block w-full text-left">
              <span className={`block overflow-hidden rounded-2xl bg-enamel ring-2 transition ${pick === x.id ? "ring-accent" : "ring-transparent group-hover:ring-line"}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={x.thumb} alt="" className={`w-full object-cover ${x.landscape ? "aspect-video" : "aspect-[4/5]"}`} loading="lazy" />
              </span>
              <span className="mt-2 line-clamp-2 block text-sm">{x.label}</span>
              {!x.approved && <span className="text-xs text-slate/80">Draft</span>}
            </button>
          </li>
        ))}
      </ul>
      <div className="lg:sticky lg:top-24 lg:self-start">
        {d && (
          <div className="space-y-5 rounded-2xl bg-enamel p-6 ring-1 ring-line">
            <div>
              <p className="font-display text-[1.5rem] font-normal">{d.label}</p>
              <p className="mt-2 text-sm text-slate">
                {d.frames.length} scene{d.frames.length === 1 ? "" : "s"} with slow camera moves and soft transitions, ending on your logo and &ldquo;Book a consultation&rdquo;. {d.landscape ? "16:9 for the waiting-room screen." : "9:16 for Reels, Stories and TikTok."}
              </p>
            </div>

            <div className="text-sm">
              <p className="font-medium">Voiceover</p>
              {voice.limit === 0 ? (
                <p className="mt-1 text-slate/80">Voiceovers have used this month's allowance. They're back on the 1st.</p>
              ) : !voice.on ? (
                <p className="mt-1 text-slate/80">Voiceovers aren&apos;t switched on yet. The owner can add an ElevenLabs key in Automations &amp; keys.</p>
              ) : (
                <>
                  <p className="mt-2 max-h-32 overflow-y-auto rounded-xl bg-surface px-3 py-2 text-slate ring-1 ring-line">{script}</p>
                  <p className="mt-1 text-xs text-slate/80">These are the approved words. To change them, edit the design and approve it again.</p>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-xs text-slate/80">{voice.limit - voice.used} left this month</span>
                    <button onClick={makeVoice} disabled={Boolean(busy) || script.trim().length < 5} className="rounded-full bg-ink px-4 py-2 text-surface disabled:opacity-40">
                      {voUrl ? "Redo voiceover" : "Make voiceover"}
                    </button>
                  </div>
                  {voIssue && <p className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-rose-800">{voIssue}</p>}
                  {voUrl && <audio src={voUrl} controls className="mt-3 w-full" />}
                </>
              )}
            </div>

            <div className="text-sm">
              <p className="font-medium">Music</p>
              <label className="mt-2 flex cursor-pointer items-center justify-between rounded-xl bg-surface px-3 py-2 ring-1 ring-line">
                <span className="truncate">{music?.name ?? "Add a track you have the rights to use"}</span>
                <input type="file" accept="audio/*" className="sr-only" onChange={(e) => setMusic(e.target.files?.[0] ?? null)} />
              </label>
              <p className="mt-1 text-xs text-slate/80">It plays quietly under the voiceover and fades out at the end.</p>
            </div>

            <CaptionVideo key={d.id} practiceId={practiceId} design={d} script={script} voUrl={voUrl} music={music} brand={brand} quota={aiVideo} />

            <button onClick={make} disabled={Boolean(busy)} className="w-full rounded-full bg-accent px-6 py-3.5 text-base font-semibold text-ink hover:brightness-110 disabled:opacity-40">
              {busy ?? "Make video"}
            </button>
            {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
            {result && <Result href={result.href} name={result.name} ext={result.ext} landscape={result.landscape} />}
          </div>
        )}
      </div>
    </div>
  );
}


/* ---------------- Caption → AI video (Runway scenes + ElevenLabs voice + burned captions) ---------------- */

function CaptionVideo({ practiceId, design, script, voUrl, music, brand, quota }: { practiceId: string; design: DesignChoice; script: string; voUrl: string | null; music: File | null; brand: Brand; quota: VoiceQuota }) {
  const [scenes, setScenes] = useState(2);
  const [ids, setIds] = useState<string[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ href: string; name: string; ext: string; landscape: boolean } | null>(null);
  const words = (script || design.script).trim();
  const ready = ids.length > 0 && ids.every((i) => urls[i]);
  const waiting = ids.length > 0 && !ready && !failed;

  useEffect(() => {
    if (!waiting) return;
    let live = true;
    const started = Date.now();
    const poll = async () => {
      for (const id of ids) {
        if (urls[id]) continue;
        const r = await generatedStatusAction(practiceId, id).catch(() => null);
        if (!live) return;
        if (r?.status === "ready" && r.url) setUrls((u) => ({ ...u, [id]: r.url! }));
        else if (r?.status === "failed") return setFailed(r.error ?? "A scene couldn't be made. Try again with fewer scenes.");
      }
      if (Date.now() - started > 8 * 60_000) setFailed("Runway is taking longer than usual. Check back in a few minutes.");
    };
    const h = setInterval(poll, 6000);
    void poll();
    return () => {
      live = false;
      clearInterval(h);
    };
  }, [waiting, ids, urls, practiceId]);

  async function start() {
    setFailed(null);
    setResult(null);
    setUrls({});
    setBusy("Starting…");
    const r = await captionClipsAction(practiceId, design.id, scenes, !design.landscape, brand.practiceName);
    setBusy(null);
    if (r.ok && r.ids) setIds(r.ids);
    else setFailed(r.message);
  }

  async function make() {
    setFailed(null);
    setResult(null);
    const blobs: string[] = [];
    let actx: AudioContext | null = null;
    try {
      setBusy("Loading scenes…");
      const videos = await Promise.all(
        ids.map(async (id) => {
          const v = document.createElement("video");
          v.crossOrigin = "anonymous";
          v.muted = true;
          v.playsInline = true;
          v.preload = "auto";
          const b = URL.createObjectURL(await (await fetch(urls[id])).blob());
          blobs.push(b);
          v.src = b;
          await new Promise((res, rej) => {
            v.addEventListener("loadeddata", res, { once: true });
            v.addEventListener("error", () => rej(new Error("A scene couldn't be loaded.")), { once: true });
          });
          return v;
        }),
      );
      const load = async (src: string) => {
        const a = new Audio();
        a.crossOrigin = "anonymous";
        a.src = src;
        a.preload = "auto";
        await new Promise((res, rej) => {
          a.addEventListener("loadedmetadata", res, { once: true });
          a.addEventListener("error", rej, { once: true });
        });
        return a;
      };
      const vo = voUrl ? await load(voUrl) : null;
      let mus: HTMLAudioElement | null = null;
      if (music) {
        const u = URL.createObjectURL(music);
        blobs.push(u);
        mus = await load(u);
      }
      // Each scene runs at least its own length; with a long voiceover the scenes stretch (looping) to fit it.
      const per = Math.max(...videos.map((v) => v.duration || 5), vo ? (vo.duration + 0.6) / videos.length : 0);
      const spans = videos.map(() => ({ start: 0, end: Math.min(20, per) }));
      const clipTotal = spans.reduce((s, c) => s + (c.end - c.start), 0);
      const seconds = sequenceSeconds(spans);
      const captions = timedCaptions(words, INTRO_SECONDS, vo ? Math.min(clipTotal, vo.duration) : clipTotal);
      const { w, h } = design.landscape ? LAYOUT_SIZE.landscape : LAYOUT_SIZE.portrait;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      let stream: MediaStream | null = null;
      if (vo || mus) {
        actx = new AudioContext();
        const dest = actx.createMediaStreamDestination();
        if (vo) actx.createMediaElementSource(vo).connect(dest);
        if (mus) {
          const g = actx.createGain();
          g.gain.value = vo ? 0.15 : 0.6;
          actx.createMediaElementSource(mus).connect(g).connect(dest);
        }
        stream = dest.stream;
        await actx.resume();
      }
      let voOn = false;
      let musOn = false;
      const rec = await recordCanvas({
        canvas,
        seconds,
        audio: stream,
        tick: (t) => {
          if (mus && !musOn) {
            musOn = true;
            void mus.play();
          }
          if (vo && !voOn && t >= INTRO_SECONDS) {
            voOn = true;
            void vo.play();
          }
          if (mus && t > seconds - 1.5) mus.volume = Math.max(0, (seconds - t) / 1.5);
          const ph = sequencePhase(t, spans);
          videos.forEach((v, i) => {
            if (ph.kind === "clip" && ph.index === i) {
              const want = ph.clipTime % Math.max(0.1, v.duration || 5);
              if (Math.abs(v.currentTime - want) > 0.35) v.currentTime = want;
              if (v.paused) void v.play().catch(() => {});
            } else if (!v.paused) v.pause();
          });
          drawEditFrame(ctx, w, h, t, { videos, clips: spans, brand, text: { title: design.name, quote: "", firstName: "", treatment: "" }, look: NEUTRAL, fill: true, captions });
        },
        onProgress: (f) => setBusy(`Making your video… ${Math.round(f * 100)}%`),
      });
      videos.forEach((v) => v.pause());
      vo?.pause();
      mus?.pause();
      setResult({ href: URL.createObjectURL(rec.blob), name: `${safe(design.name)}-ai${design.approved ? "" : "-DRAFT"}`, ext: rec.ext, landscape: design.landscape });
    } catch (e) {
      setFailed(e instanceof Error ? e.message : "The video couldn't be made. Try again.");
    } finally {
      void actx?.close();
      blobs.forEach((u) => URL.revokeObjectURL(u));
      setBusy(null);
    }
  }

  return (
    <div className="border-t border-line pt-5 text-sm">
      <p className="font-medium">AI video from the caption</p>
      <p className="mt-1 text-slate">
        Runway films new scenes from your caption&apos;s words, then Arc adds your voiceover, the words as captions, and your closing card. Scenes show the feeling of the message, never treatment results.
      </p>
      {!quota.on ? (
        <p className="mt-2 text-slate/80">AI video isn&apos;t switched on yet. The owner can add a Runway key in Automations &amp; keys.</p>
      ) : (
        <>
          <div className="mt-3 flex items-center gap-3">
            <label className="flex items-center gap-2">
              <span className="text-slate">Scenes</span>
              <select value={scenes} onChange={(e) => setScenes(Number(e.target.value))} disabled={waiting} className="rounded-lg px-2 py-1">
                {[1, 2, 3].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <span className="text-xs text-slate/80">{Math.max(0, quota.limit - quota.used)} left this month</span>
          </div>
          {!voUrl && <p className="mt-2 text-xs text-slate/80">Make the voiceover above first if you want the video narrated. Without one, the captions run on their own.</p>}
          <div className="mt-3 flex gap-2">
            <button onClick={start} disabled={Boolean(busy) || waiting || words.length < 5} className="rounded-full bg-ink px-4 py-2 text-surface disabled:opacity-40">
              {ids.length ? "Film new scenes" : "Film scenes"}
            </button>
            {ready && (
              <button onClick={make} disabled={Boolean(busy)} className="rounded-full bg-accent px-4 py-2 font-semibold text-ink disabled:opacity-40">
                {busy ?? "Make AI video"}
              </button>
            )}
          </div>
          {waiting && (
            <p className="mt-2 text-slate" role="status">
              Filming {Object.keys(urls).length} of {ids.length} scenes ready…
            </p>
          )}
          {busy && !ready && <p className="mt-2 text-slate">{busy}</p>}
          {failed && <p className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-rose-800">{failed}</p>}
          {result && <Result href={result.href} name={result.name} ext={result.ext} landscape={result.landscape} />}
        </>
      )}
    </div>
  );
}

/* ---------------- Bits ---------------- */

function Result({ href, name, ext, landscape }: { href: string; name: string; ext: string; landscape: boolean }) {
  return (
    <div className="mt-5 rounded-2xl bg-enamel p-4 ring-1 ring-line">
      <video src={href} controls playsInline className={`mx-auto rounded-2xl bg-ink ${landscape ? "w-full" : "max-h-96"}`} />
      <a href={href} download={`${name}.${ext}`} className="mt-4 block rounded-full bg-ink px-5 py-3 text-center text-sm font-medium text-surface">
        Download {ext.toUpperCase()}
      </a>
      {ext === "webm" && <p className="mt-2 text-xs text-slate/80">This browser records WebM. For Instagram, use Chrome or Safari on a computer to get an MP4.</p>}
    </div>
  );
}

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[2.25rem_1fr] gap-4">
      <span aria-hidden className={`grid h-9 w-9 place-items-center rounded-full font-display text-sm font-semibold ${done ? "bg-ink text-surface" : "bg-enamel text-slate/80 ring-1 ring-line"}`}>
        {n}
      </span>
      <div>
        <h2 className="font-display text-[1.3rem] font-normal leading-9">{title}</h2>
        <div className="mt-2">{children}</div>
      </div>
    </li>
  );
}

function Field({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={`block ${wide ? "sm:col-span-2" : ""}`}>
      <span className="mb-1 block text-slate">{label}</span>
      {children}
    </label>
  );
}

function RangeRow({ label, value, min = 0, max, onChange }: { label: string; value: number; min?: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="grid grid-cols-[5rem_1fr_3rem] items-center gap-3">
      <span className="text-slate">{label}</span>
      <input type="range" min={min} max={max} step={0.1} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--color-accent)]" />
      <span className="text-right tabular-nums text-slate/80">{fmt(value)}</span>
    </label>
  );
}
