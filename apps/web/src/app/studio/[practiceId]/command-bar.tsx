"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { processUploads } from "../../app/[practiceId]/media/actions";
import { runStudioCommand } from "./actions";

export interface Chip {
  label: string;
  prompt: string;
  gradient: string;
  icon: string;
}

const THINKING = ["Reading your request…", "Pulling your Brand Kit…", "Choosing the best photos…", "Writing evidence-based copy…", "Designing your assets…", "Running compliance checks…"];

export function CommandBar({ practiceId, chips, canAttach, firstName }: { practiceId: string; chips: Chip[]; canAttach: boolean; firstName: string | null }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [attached, setAttached] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const [step, setStep] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!pending) return;
    setStep(0);
    const t = setInterval(() => setStep((s) => Math.min(THINKING.length - 1, s + 1)), 1400);
    return () => clearInterval(t);
  }, [pending]);

  async function attach(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name)).slice(0, 10);
    if (!list.length) return;
    setUploading(true);
    setResult(null);
    const supabase = createBrowserSupabase();
    const paths: string[] = [];
    for (const f of list) {
      if (f.size > 30 * 1024 * 1024) continue;
      const ext = (f.name.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
      const path = `${practiceId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from("clinical-inbox").upload(path, f, { contentType: f.type || "image/jpeg" });
      if (!error) paths.push(path);
    }
    const r = paths.length ? await processUploads(practiceId, { paths, kind: "intraoral" }) : { ok: false, message: "Upload failed.", assetIds: [] };
    setAttached((a) => [...a, ...(r.assetIds ?? [])].slice(0, 10));
    if (!r.ok) setResult({ ok: false, message: r.message });
    setUploading(false);
  }

  function submit(prompt: string, origin: "user" | "chip" = "user") {
    if (prompt.trim().length < 3 || pending) return;
    setResult(null);
    start(async () => {
      const r = await runStudioCommand(practiceId, prompt, attached, origin);
      setResult(r);
      if (r.ok) {
        setText("");
        setAttached([]);
        router.refresh();
      }
    });
  }

  return (
    <section className="max-w-3xl">
      <h1 className="font-display text-4xl font-semibold leading-[1.02] text-ink sm:text-6xl">
        What shall we make{firstName ? `, ${firstName}` : ""}?
      </h1>
      <p className="mt-3 text-lg text-stone-600">Describe it in a sentence. Arc writes, designs and checks it, and adds its own photography if you don't add yours.</p>

      <div
        onDragOver={(e) => {
          if (!canAttach) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          if (!canAttach) return;
          e.preventDefault();
          setDragging(false);
          attach(e.dataTransfer.files);
        }}
        className={`mt-7 rounded-[28px] bg-white p-[2px] shadow-[0_20px_50px_-24px_rgba(23,32,30,0.35)] ring-1 transition ${dragging ? "ring-2 ring-accent" : "ring-line"}`}
      >
        <div className="rounded-[26px] bg-white p-3">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit(text);
              }
            }}
            rows={3}
            maxLength={1000}
            disabled={pending}
            placeholder="e.g. Create an Instagram carousel, a waiting-room TV slide and an A5 reception flyer explaining dental implants using my latest implant photos."
            aria-label="Describe what you'd like to make"
            className="w-full resize-none border-0 bg-transparent px-3 py-2 text-lg leading-relaxed text-stone-900 placeholder:text-stone-400 focus:outline-none"
          />
          <div className="flex items-center justify-between gap-3 px-1">
            <div className="flex items-center gap-2">
              {canAttach && (
                <>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading || pending}
                    className="flex items-center gap-1.5 rounded-full border border-stone-200 px-3 py-1.5 text-sm text-stone-600 hover:border-stone-400 hover:text-ink"
                  >
                    {uploading ? "Cleaning photos…" : "Add photos"}
                  </button>
                  <input ref={fileRef} type="file" multiple accept="image/*,.heic,.heif" className="hidden" onChange={(e) => e.target.files && attach(e.target.files)} />
                </>
              )}
              <div className="flex -space-x-2">
                {attached.map((id) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={id} src={`/app/${practiceId}/media/file/${id}/thumb`} alt="Attached photo" className="h-8 w-8 rounded-full border-2 border-white object-cover shadow" />
                ))}
              </div>
            </div>
            <button
              onClick={() => submit(text)}
              disabled={pending || text.trim().length < 3}
              className="rounded-full bg-accent px-6 py-2.5 font-semibold text-white transition hover:brightness-110 disabled:opacity-40"
            >
              {pending ? "Creating…" : "Create"}
            </button>
          </div>
        </div>
      </div>
      {canAttach && <p className="mt-2 text-xs text-stone-500">Drop photos anywhere on the bar. Location and camera details are removed automatically.</p>}

      {pending && (
        <div role="status" className="mt-6 flex items-center gap-3 text-sm font-medium text-accent">
          <span className="h-2.5 w-2.5 animate-ping rounded-full bg-accent" />
          {THINKING[step]}
        </div>
      )}
      {result && !pending && (
        <p role="status" className={`mt-5 rounded-2xl px-4 py-3 text-sm ${result.ok ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>
          {result.message}
        </p>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        {chips.map((c) => (
          <button
            key={c.label}
            disabled={pending}
            onClick={() => submit(c.prompt, "chip")}
            title={c.prompt}
            className="rounded-full bg-white px-3.5 py-1.5 text-[13px] text-stone-600 ring-1 ring-line transition hover:text-ink hover:ring-stone-300 disabled:opacity-50"
          >
            {c.label}
          </button>
        ))}
      </div>
    </section>
  );
}
