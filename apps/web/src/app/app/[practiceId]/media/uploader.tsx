"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createBrowserSupabase } from "@/lib/supabase/browser";
import { processUploads } from "./actions";

const KINDS = [
  ["intraoral", "Intraoral"],
  ["smile", "Smile / lips"],
  ["extraoral", "Extraoral / face"],
  ["radiograph", "Radiograph"],
  ["other", "Other"],
] as const;

export function KindSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="rounded-md border border-stone-300 px-2 py-2 text-sm">
      {KINDS.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
}

export function StoragePicker({
  vaultEnabled,
  patients,
  value,
  onChange,
}: {
  vaultEnabled: boolean;
  patients: { id: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  if (!vaultEnabled) return null;
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className="rounded-md border border-stone-300 px-2 py-2 text-sm">
      <option value="">Standard (anonymise before use)</option>
      {patients.map((p) => (
        <option key={p.id} value={p.id}>
          Vault · {p.label}
        </option>
      ))}
    </select>
  );
}

export function Uploader({ practiceId, vaultEnabled, patients }: { practiceId: string; vaultEnabled: boolean; patients: { id: string; label: string }[] }) {
  const router = useRouter();
  const [kind, setKind] = useState("intraoral");
  const [patient, setPatient] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function onFiles(files: FileList) {
    const list = Array.from(files).slice(0, 25);
    if (!list.length) return;
    setBusy(true);
    setMsg(null);
    const supabase = createBrowserSupabase();
    const paths: string[] = [];
    for (const f of list) {
      if (f.size > 30 * 1024 * 1024) continue;
      // Never reuse the camera's file name: it can contain patient names or dates.
      const ext = (f.name.split(".").pop() ?? "jpg").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "jpg";
      const path = `${practiceId}/${crypto.randomUUID()}.${ext}`;
      const { error } = await supabase.storage.from("clinical-inbox").upload(path, f, { contentType: f.type || "image/jpeg" });
      if (!error) paths.push(path);
    }
    if (!paths.length) {
      setBusy(false);
      setMsg({ ok: false, text: "Upload failed. Use JPG, PNG, HEIC or WebP under 30 MB." });
      return;
    }
    const r = await processUploads(practiceId, { paths, kind: kind as never, vaultPatientId: patient || null });
    setBusy(false);
    setMsg({ ok: r.ok, text: r.message });
    router.refresh();
  }

  return (
    <div className="rounded-lg border-2 border-dashed border-stone-300 bg-white p-6">
      <div className="flex flex-wrap items-center gap-3">
        <KindSelect value={kind} onChange={setKind} />
        <StoragePicker vaultEnabled={vaultEnabled} patients={patients} value={patient} onChange={setPatient} />
        <label className={`cursor-pointer rounded-md bg-brand px-4 py-2 text-sm font-medium text-white ${busy ? "opacity-60" : ""}`}>
          {busy ? "Processing…" : "Upload photos"}
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/tiff"
            className="hidden"
            disabled={busy}
            onChange={(e) => e.target.files && onFiles(e.target.files)}
          />
        </label>
      </div>
      <p className="mt-3 text-xs text-stone-500">Up to 25 at a time. File names and all embedded metadata are discarded.</p>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</p>}
    </div>
  );
}
