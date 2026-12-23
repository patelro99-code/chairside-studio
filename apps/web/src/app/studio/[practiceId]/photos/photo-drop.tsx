"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { processUploads } from "@/app/app/[practiceId]/media/actions";

/** Drag photos in. Location and camera details are removed on arrival; originals are kept untouched. */
export function PhotoDrop({ practiceId, canUpload }: { practiceId: string; canUpload: boolean }) {
  const router = useRouter();
  const [kind, setKind] = useState<"other" | "smile" | "intraoral" | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function onFiles(files: File[]) {
    if (!kind) return setMsg({ ok: false, text: "Choose what kind of photos these are first." });
    const list = files.filter((f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name)).slice(0, 25);
    if (!list.length) return setMsg({ ok: false, text: "Drop photos (JPG, PNG, HEIC or WebP). Videos go in the Video studio." });
    setBusy(true);
    setMsg(null);
    const supabase = createBrowserSupabase();
    const paths: string[] = [];
    for (const f of list) {
      if (f.size > 30 * 1024 * 1024) continue;
      const ext = (f.name.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
      const path = `${practiceId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from("clinical-inbox").upload(path, f, { contentType: f.type || "image/jpeg" });
      if (!error) paths.push(path);
    }
    const r = paths.length ? await processUploads(practiceId, { paths, kind }) : { ok: false, message: "Upload failed. Use photos under 30 MB." };
    setBusy(false);
    setMsg({ ok: r.ok, text: r.message });
    router.refresh();
  }

  if (!canUpload) return <p className="mt-8 text-sm text-slate/80">A clinician or the practice owner can add photos.</p>;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void onFiles([...(e.dataTransfer.files ?? [])]);
      }}
      className={`mt-8 rounded-2xl border-2 border-dashed p-6 transition ${over ? "border-accent bg-enamel" : "border-line bg-enamel/60"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-display text-[1.5rem] font-normal">{busy ? "Cleaning and adding photos…" : "Drag photos here"}</p>
          <p className="text-sm text-slate">Location and camera details are removed automatically.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {(
            [
              ["other", "Team or practice"],
              ["smile", "Patient smile"],
              ["intraoral", "Clinical close-up"],
            ] as const
          ).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setKind(k)} aria-pressed={kind === k} className={`rounded-full px-3 py-1.5 ring-1 ${kind === k ? "bg-ink text-surface ring-ink" : "bg-enamel ring-line"}`}>
              {l}
            </button>
          ))}
          <label className={`rounded-full bg-accent px-4 py-2 font-medium text-ink ${busy || !kind ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}>
            Choose photos
            <input type="file" multiple accept="image/*,.heic,.heif" className="sr-only" disabled={busy || !kind} onChange={(e) => void onFiles([...(e.target.files ?? [])])} />
          </label>
        </div>
      </div>
      {!kind && <p className="mt-3 text-xs text-slate">First choose what kind of photos these are.</p>}
      {kind && kind !== "other" && <p className="mt-3 text-xs text-slate/80">Patient photos can be cropped, rotated and flipped, but not filtered or edited with AI.</p>}
      {msg && <p className={`mt-3 rounded-xl px-3 py-2 text-sm ${msg.ok ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad"}`}>{msg.text}</p>}
    </div>
  );
}
