"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Brand, drawShotsFrame, drawTestimonialFrame, loadImage, recordCanvas, type Recording, sha256Hex } from "@/lib/video/compose";
import { autoShots, channelForLayout, INTRO_SECONDS, LAYOUT_SIZE, type Layout, testimonialPhase, testimonialSeconds, totalSeconds } from "@/lib/video/timeline";
import type { TestimonialCase, VideoBrand } from "@/lib/testimonials";
import { takePendingVideo } from "@/lib/video/pending";
import { approveVideoExport, checkWordsAction } from "./actions";

export interface DesignChoice {
  id: string;
  label: string;
  approved: boolean;
  landscape: boolean;
  frames: string[];
  thumb: string;
  name: string;
}

type Mode = "testimonial" | "design";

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

export function VideoStudio(props: { practiceId: string; brand: VideoBrand; cases: TestimonialCase[]; designs: DesignChoice[]; focus: string | null; canExportTestimonials: boolean }) {
  const [mode, setMode] = useState<Mode>(props.focus ? "design" : "testimonial");
  const brand = useBrand(props.brand);
  return (
    <div className="mt-8">
      <div role="tablist" aria-label="What are you making?" className="inline-flex rounded-full bg-white p-1 ring-1 ring-line">
        {(
          [
            ["testimonial", "Patient testimonial"],
            ["design", "From a design"],
          ] as const
        ).map(([m, label]) => (
          <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`rounded-full px-5 py-2 text-sm font-medium ${mode === m ? "bg-ink text-white" : "text-stone-600 hover:text-ink"}`}>
            {label}
          </button>
        ))}
      </div>
      {!brand ? (
        <p className="mt-10 text-stone-500">Loading your brand…</p>
      ) : mode === "testimonial" ? (
        <TestimonialMaker {...props} brand={brand} />
      ) : (
        <DesignMaker designs={props.designs} focus={props.focus} brand={brand} />
      )}
    </div>
  );
}

/* ---------------- Testimonial ---------------- */

function TestimonialMaker({ practiceId, brand, cases, canExportTestimonials }: { practiceId: string; brand: Brand; cases: TestimonialCase[]; canExportTestimonials: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audio = useRef<{ ctx: AudioContext; dest: MediaStreamAudioDestinationNode } | null>(null);
  const raf = useRef<number | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [duration, setDuration] = useState(0);
  const [trim, setTrim] = useState({ start: 0, end: 0 });
  const [layout, setLayout] = useState<Layout>("portrait");
  const [brighten, setBrighten] = useState(0);
  const [fill, setFill] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [treatment, setTreatment] = useState("");
  const [quote, setQuote] = useState("");
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState<"patient" | "team" | "nobody">("patient");
  const [caseId, setCaseId] = useState("");
  const [signedOn, setSignedOn] = useState(() => new Date().toISOString().slice(0, 10));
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
  const autoTitle = firstName.trim() ? `${firstName.trim()}'s ${treatment.trim() || "smile"} story` : "A patient's story";
  const text = useMemo(() => ({ firstName: firstName.trim() || "Patient", treatment: treatment.trim() || "Treatment", quote, title: title.trim() || autoTitle }), [firstName, treatment, quote, title, autoTitle]);
  const seconds = testimonialSeconds(trim.start, trim.end);
  const chosen = cases.find((c) => c.id === caseId) ?? null;
  const channel = channelForLayout(layout);
  const newPatient = subject === "patient" && !caseId;
  const consentBlock =
    subject !== "patient"
      ? null
      : newPatient
        ? consentAgreed && firstName.trim()
          ? null
          : "Confirm the patient's signed consent to appear in your marketing."
        : !chosen
          ? "Choose the patient this testimonial belongs to."
          : channel === "social"
            ? chosen.social
            : chosen.inPractice;

  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  // A video dropped on the Studio home arrives here.
  useEffect(() => {
    const f = takePendingVideo();
    if (f) onFile(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Same words checks as every design (no "pain-free", "guaranteed", "best"...).
  useEffect(() => {
    const words = [quote, title, treatment].join(" ").trim();
    if (!words) return setIssues([]);
    const h = setTimeout(() => checkWordsAction(practiceId, words).then(setIssues).catch(() => {}), 500);
    return () => clearTimeout(h);
  }, [quote, title, treatment, practiceId]);

  const paint = useCallback(
    (t: number) => {
      const c = canvasRef.current;
      const v = videoRef.current;
      if (!c || !v) return;
      const ctx = c.getContext("2d");
      if (ctx) drawTestimonialFrame(ctx, c.width, c.height, v, brand, text, t, trim, brighten, fill);
    },
    [brand, text, trim, brighten, fill],
  );

  /** Keeps the real video in step with the output clock. */
  const sync = useCallback(
    (t: number) => {
      const v = videoRef.current;
      if (!v) return;
      const ph = testimonialPhase(t, trim.start, trim.end);
      if (ph.kind === "clip") {
        if (Math.abs(v.currentTime - ph.clipTime) > 0.35) v.currentTime = ph.clipTime;
        if (v.paused) void v.play().catch(() => {});
      } else if (!v.paused) v.pause();
    },
    [trim],
  );

  // Redraw the still preview when settings change.
  useEffect(() => {
    if (!playing) paint(INTRO_SECONDS + 0.8);
  }, [paint, playing, layout]);

  function onFile(f: File | undefined) {
    if (!f) return;
    if (!f.type.startsWith("video/")) return setError("Choose a video file (MP4 or MOV from a phone works best).");
    setError(null);
    setResult(null);
    setFile(f);
    setUrl(URL.createObjectURL(f));
  }

  function onLoaded() {
    const v = videoRef.current!;
    const d = Number.isFinite(v.duration) ? v.duration : 60;
    setDuration(d);
    setTrim({ start: 0, end: Math.min(d, 60) });
    setLayout(v.videoWidth > v.videoHeight * 1.2 ? "landscape" : "portrait");
    v.currentTime = Math.min(1, d / 3);
  }

  function ensureAudio() {
    const v = videoRef.current!;
    if (audio.current) return audio.current;
    const ctx = new AudioContext();
    const src = ctx.createMediaElementSource(v);
    const dest = ctx.createMediaStreamDestination();
    src.connect(ctx.destination);
    src.connect(dest);
    audio.current = { ctx, dest };
    return audio.current;
  }

  function stopPreview() {
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = null;
    videoRef.current?.pause();
    setPlaying(false);
  }

  async function preview() {
    if (playing) return stopPreview();
    const v = videoRef.current!;
    ensureAudio();
    await audio.current!.ctx.resume();
    v.currentTime = trim.start;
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

  async function exportVideo() {
    if (!file || !canvasRef.current) return;
    stopPreview();
    setError(null);
    setResult(null);
    try {
      setBusy("Checking consent…");
      const sourceSha256 = await sha256Hex(file);
      const ok = await approveVideoExport(practiceId, {
        subject,
        caseId: subject === "patient" && caseId ? caseId : null,
        newPatient: newPatient ? { firstName: firstName.trim(), treatment: treatment.trim(), channels: [...new Set([channel, ...alsoChannels])], signedOn, documentSha256: consentDoc?.sha ?? null } : null,
        channel,
        layout,
        seconds,
        sourceSha256,
        genuine,
        words: [quote, title, treatment, firstName].join(" "),
      });
      if (ok.caseId) setCaseId(ok.caseId);
      if (!ok.ok) throw new Error(ok.message);
      const v = videoRef.current!;
      const a = ensureAudio();
      await a.ctx.resume();
      v.currentTime = trim.start;
      await new Promise((r) => v.addEventListener("seeked", r, { once: true }));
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
      v.pause();
      setResult({ href: URL.createObjectURL(rec.blob), name: `${safe(firstName || "patient")}-testimonial-${layout}`, ext: rec.ext });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The video couldn't be made. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const needsName = subject === "patient";
  const ready = file && !consentBlock && genuine && issues.length === 0 && (!needsName || firstName.trim()) && (subject !== "patient" || canExportTestimonials);

  return (
    <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_26rem]">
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
            onFile(e.dataTransfer.files?.[0]);
          }}
          className={`relative mx-auto overflow-hidden rounded-[2rem] bg-ink transition ${dragging ? "ring-4 ring-accent" : ""} ${layout === "landscape" ? "w-full" : layout === "square" ? "max-w-md" : "max-w-xs"}`}
          style={{ aspectRatio: `${size.w} / ${size.h}` }}
        >
          <canvas ref={canvasRef} width={size.w} height={size.h} className="h-full w-full" aria-label="Video preview" />
          {!file && (
            <label className="absolute inset-0 grid cursor-pointer place-items-center bg-ink p-8 text-center text-white">
              <span>
                <span className="block font-display text-2xl font-semibold">Drag a video here</span>
                <span className="mt-2 block text-sm text-white/70">A patient testimonial, your team, or a tour of the practice. MP4 or MOV from a phone. It stays on this computer.</span>
                <span className="mt-6 inline-block rounded-full bg-white px-5 py-2.5 text-sm font-medium text-ink">Or choose a file</span>
              </span>
              <input type="file" accept="video/*" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
          )}
        </div>
        {/* The real footage, used as the canvas source. */}
        {url && <video ref={videoRef} src={url} onLoadedMetadata={onLoaded} onSeeked={() => !playing && paint(INTRO_SECONDS + 0.8)} playsInline preload="auto" aria-hidden className="pointer-events-none absolute h-px w-px opacity-0" />}
        {file && (
          <div className="mt-4 flex items-center justify-center gap-3">
            <button onClick={preview} disabled={Boolean(busy)} className="rounded-full bg-white px-5 py-2.5 text-sm font-medium ring-1 ring-line hover:ring-stone-400">
              {playing ? "Stop preview" : `Play preview (${fmt(seconds)})`}
            </button>
            <label className="cursor-pointer text-sm text-stone-600 underline-offset-4 hover:underline">
              Replace video
              <input type="file" accept="video/*" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
          </div>
        )}
      </div>

      <ol className="space-y-8">
        <Step n={1} title="Trim to the best moment" done={Boolean(file)}>
          {file ? (
            <div className="space-y-3 text-sm">
              <RangeRow label="Starts at" value={trim.start} max={Math.max(0, trim.end - 1)} onChange={(x) => setTrim((t) => ({ ...t, start: x }))} />
              <RangeRow label="Ends at" value={trim.end} min={trim.start + 1} max={duration} onChange={(x) => setTrim((t) => ({ ...t, end: x }))} />
              <p className="text-stone-500">Clip length {fmt(trim.end - trim.start)}. Keep Reels under 60 seconds; 20–40 works best.</p>
            </div>
          ) : (
            <p className="text-sm text-stone-500">Add a video first.</p>
          )}
        </Step>

        <Step n={2} title="Add the words" done={Boolean(firstName.trim())}>
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <Field label={subject === "patient" ? "Patient's first name" : "Name on screen (optional)"}>
              <input value={firstName} maxLength={30} onChange={(e) => setFirstName(e.target.value)} className="w-full px-3 py-2" placeholder="Sarah" />
            </Field>
            <Field label="Treatment">
              <input value={treatment} maxLength={40} onChange={(e) => setTreatment(e.target.value)} className="w-full px-3 py-2" placeholder="Invisalign" />
            </Field>
            <Field label="Their words on screen (optional)" wide>
              <textarea value={quote} maxLength={160} rows={2} onChange={(e) => setQuote(e.target.value)} className="w-full px-3 py-2" placeholder="I finally smile in photos again." />
            </Field>
            <Field label="Opening title" wide>
              <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} className="w-full px-3 py-2" placeholder={autoTitle} />
            </Field>
          </div>
          <p className="mt-2 text-xs text-stone-500">{subject === "patient" ? "Use the patient's own words. Their first name only, unless they agreed to more." : "Keep it short. Say what's true about your practice, no superlatives."}</p>
          {issues.map((m) => (
            <p key={m} className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {m}
            </p>
          ))}
        </Step>

        <Step n={3} title="Choose where it's going" done>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(LAYOUT_SIZE) as Layout[]).map((l) => (
              <button key={l} onClick={() => setLayout(l)} aria-pressed={layout === l} className={`rounded-2xl px-3 py-3 text-left text-sm ring-1 ${layout === l ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:ring-stone-400"}`}>
                <span className="block font-medium">{LAYOUT_SIZE[l].label.split(" ").slice(0, -1).join(" ")}</span>
                <span className={`block text-xs ${layout === l ? "text-white/70" : "text-stone-500"}`}>{LAYOUT_SIZE[l].label.split(" ").at(-1)}</span>
              </button>
            ))}
          </div>
          <label className="mt-4 flex items-start gap-3 text-sm">
            <input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} className="mt-1" />
            <span>
              Zoom to fill the screen
              <span className="block text-xs text-stone-500">Off shows the whole video over a soft blurred background. Check the preview that nobody is cut off.</span>
            </span>
          </label>
          <label className="mt-4 block text-sm">
            <span className="flex justify-between">
              <span>Brighten the whole video</span>
              <span className="text-stone-500">{Math.round(brighten * 100)}%</span>
            </span>
            <input type="range" min={0} max={0.3} step={0.01} value={brighten} onChange={(e) => setBrighten(Number(e.target.value))} className="mt-2 w-full accent-[var(--color-accent)]" />
            <span className="mt-1 block text-xs text-stone-500">Lighting only. Faces and teeth are never retouched.</span>
          </label>
        </Step>

        <Step n={4} title="Who's in this video?" done={Boolean(result)}>
          <div role="radiogroup" className="grid grid-cols-3 gap-2 text-sm">
            {(
              [
                ["patient", "A patient"],
                ["team", "Me or my team"],
                ["nobody", "Nobody identifiable"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} role="radio" aria-checked={subject === k} onClick={() => setSubject(k)} className={`rounded-2xl px-3 py-2.5 text-left ring-1 ${subject === k ? "bg-ink text-white ring-ink" : "bg-white ring-line hover:ring-stone-400"}`}>
                {label}
              </button>
            ))}
          </div>

          {subject === "patient" && (
            <div className="mt-4 space-y-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-line">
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
                      <input type="date" value={signedOn} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setSignedOn(e.target.value)} className="w-full px-3 py-2" />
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
                  <p className="text-xs text-stone-500">Only a fingerprint of the form is stored, as proof it existed. The form itself stays with you.</p>
                  <fieldset>
                    <legend className="text-stone-600">Their consent also covers</legend>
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
                    <span>{firstName.trim() || "The patient"} signed consent to appear, face included, in our {channel === "social" ? "social media" : "waiting-room screens"}{alsoChannels.length ? " and the places ticked above" : ""}.</span>
                  </label>
                </>
              ) : (
                consentBlock && <p className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900">{consentBlock}</p>
              )}
              {!canExportTestimonials && <p className="text-stone-500">A clinician or the practice owner needs to export patient testimonials.</p>}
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
          <button onClick={exportVideo} disabled={!ready || Boolean(busy)} className="mt-5 w-full rounded-full bg-accent px-6 py-3.5 text-base font-semibold text-white shadow-sm hover:brightness-110 disabled:opacity-40">
            {busy ?? "Make video"}
          </button>
          {busy?.startsWith("Making") && <p className="mt-2 text-center text-xs text-stone-500">Keep this tab open while it records in real time.</p>}
          {error && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
          {result && (
            <div className="mt-5 rounded-3xl bg-white p-4 ring-1 ring-line">
              <video src={result.href} controls playsInline className="mx-auto max-h-96 rounded-2xl bg-ink" />
              <a href={result.href} download={`${result.name}.${result.ext}`} className="mt-4 block rounded-full bg-ink px-5 py-3 text-center text-sm font-medium text-white">
                Download {result.ext.toUpperCase()}
              </a>
              {result.ext === "webm" && <p className="mt-2 text-xs text-stone-500">This browser records WebM. For Instagram, use Chrome 126+ or Safari to get an MP4.</p>}
            </div>
          )}
        </Step>
      </ol>
    </div>
  );
}

/* ---------------- Design → video ---------------- */

function DesignMaker({ designs, focus, brand }: { designs: DesignChoice[]; focus: string | null; brand: Brand }) {
  const [pick, setPick] = useState<string | null>(focus && designs.some((d) => d.id === focus) ? focus : (designs[0]?.id ?? null));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ href: string; name: string; ext: string; landscape: boolean } | null>(null);
  const d = designs.find((x) => x.id === pick) ?? null;

  async function make() {
    if (!d) return;
    setError(null);
    setResult(null);
    try {
      setBusy("Loading designs…");
      const imgs = await Promise.all(d.frames.map(loadImage));
      const shots = autoShots(d.frames, d.frames.length > 4 ? 2.6 : 3.4);
      const { w, h } = d.landscape ? LAYOUT_SIZE.landscape : LAYOUT_SIZE.portrait;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      const rec = await recordCanvas({ canvas, seconds: totalSeconds(shots), tick: (t) => drawShotsFrame(ctx, w, h, shots, imgs, brand, t), onProgress: (f) => setBusy(`Making your video… ${Math.round(f * 100)}%`) });
      setResult({ href: URL.createObjectURL(rec.blob), name: `${safe(d.name)}${d.approved ? "" : "-DRAFT"}`, ext: rec.ext, landscape: d.landscape });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The video couldn't be made. Try again.");
    } finally {
      setBusy(null);
    }
  }

  if (!designs.length) return <p className="mt-10 max-w-md text-stone-600">Make a carousel, Reel or story in the Studio first, then come back to turn it into a video.</p>;

  return (
    <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {designs.map((x) => (
          <li key={x.id}>
            <button onClick={() => setPick(x.id)} aria-pressed={pick === x.id} className={`group block w-full text-left`}>
              <span className={`block overflow-hidden rounded-2xl bg-white ring-2 transition ${pick === x.id ? "ring-accent" : "ring-transparent group-hover:ring-line"}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={x.thumb} alt="" className={`w-full object-cover ${x.landscape ? "aspect-video" : "aspect-[4/5]"}`} loading="lazy" />
              </span>
              <span className="mt-2 line-clamp-2 block text-sm">{x.label}</span>
              {!x.approved && <span className="text-xs text-stone-500">Draft</span>}
            </button>
          </li>
        ))}
      </ul>
      <div className="lg:sticky lg:top-24 lg:self-start">
        {d && (
          <div className="rounded-3xl bg-white p-6 ring-1 ring-line">
            <p className="font-display text-xl font-semibold">{d.label}</p>
            <p className="mt-2 text-sm text-stone-600">
              {d.frames.length} scene{d.frames.length === 1 ? "" : "s"} with slow camera moves and soft transitions, ending on your logo and &ldquo;Book a consultation&rdquo;. {d.landscape ? "16:9 for the waiting-room screen." : "9:16 for Reels, Stories and TikTok."}
            </p>
            {!d.approved && <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">This design isn&apos;t approved yet, so the file is marked DRAFT. Approve it in the Studio before posting.</p>}
            <button onClick={make} disabled={Boolean(busy)} className="mt-5 w-full rounded-full bg-accent px-6 py-3.5 text-base font-semibold text-white hover:brightness-110 disabled:opacity-40">
              {busy ?? "Make video"}
            </button>
            {error && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
            {result && (
              <div className="mt-5">
                <video src={result.href} controls playsInline className={`mx-auto rounded-2xl bg-ink ${result.landscape ? "w-full" : "max-h-96"}`} />
                <a href={result.href} download={`${result.name}.${result.ext}`} className="mt-4 block rounded-full bg-ink px-5 py-3 text-center text-sm font-medium text-white">
                  Download {result.ext.toUpperCase()}
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------- Bits ---------------- */

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <li className="grid grid-cols-[2.25rem_1fr] gap-4">
      <span aria-hidden className={`grid h-9 w-9 place-items-center rounded-full font-display text-sm font-semibold ${done ? "bg-ink text-white" : "bg-white text-stone-500 ring-1 ring-line"}`}>
        {n}
      </span>
      <div>
        <h2 className="font-display text-lg font-semibold leading-9">{title}</h2>
        <div className="mt-2">{children}</div>
      </div>
    </li>
  );
}

function Field({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <label className={`block ${wide ? "sm:col-span-2" : ""}`}>
      <span className="mb-1 block text-stone-600">{label}</span>
      {children}
    </label>
  );
}

function RangeRow({ label, value, min = 0, max, onChange }: { label: string; value: number; min?: number; max: number; onChange: (v: number) => void }) {
  return (
    <label className="grid grid-cols-[5rem_1fr_3rem] items-center gap-3">
      <span className="text-stone-600">{label}</span>
      <input type="range" min={min} max={max} step={0.1} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--color-accent)]" />
      <span className="text-right tabular-nums text-stone-500">{fmt(value)}</span>
    </label>
  );
}
