"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { importFromProvider } from "../../actions";
import { KindSelect, StoragePicker } from "../../uploader";

interface Item {
  id: string;
  name: string;
  size: number | null;
  modifiedAt: string | null;
}

export function ImportPicker({
  practiceId,
  provider,
  items,
  vaultEnabled,
  patients,
}: {
  practiceId: string;
  provider: string;
  items: Item[];
  vaultEnabled: boolean;
  patients: { id: string; label: string }[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [kind, setKind] = useState("intraoral");
  const [patient, setPatient] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else if (n.size < 25) n.add(id);
      return n;
    });

  if (!items.length) return <p className="text-sm text-stone-500">No images found in this location.</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <KindSelect value={kind} onChange={setKind} />
        <StoragePicker vaultEnabled={vaultEnabled} patients={patients} value={patient} onChange={setPatient} />
        <button
          disabled={busy || selected.size === 0}
          onClick={async () => {
            setBusy(true);
            const r = await importFromProvider(practiceId, provider, { ids: [...selected], kind: kind as never, vaultPatientId: patient || null });
            setBusy(false);
            setMsg({ ok: r.ok, text: r.message });
            if (r.ok) router.push(`/app/${practiceId}/media?filter=review`);
          }}
          className="rounded-md bg-brand px-4 py-2 text-sm text-white disabled:opacity-50"
        >
          {busy ? "Importing…" : `Import ${selected.size || ""} selected`}
        </button>
      </div>
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-red-700"}`}>{msg.text}</p>}
      <ul className="divide-y divide-stone-100 rounded-lg border border-stone-200 bg-white">
        {items.map((i) => (
          <li key={i.id}>
            <label className="flex cursor-pointer items-center gap-3 px-4 py-2 text-sm">
              <input type="checkbox" checked={selected.has(i.id)} onChange={() => toggle(i.id)} />
              <span className="flex-1 truncate">{i.name}</span>
              <span className="text-xs text-stone-500">
                {i.size ? `${(i.size / 1024 / 1024).toFixed(1)} MB` : ""} {i.modifiedAt ? new Date(i.modifiedAt).toLocaleDateString("en-GB") : ""}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="text-xs text-stone-500">File names are shown here only; they aren&apos;t saved. Up to 25 per import.</p>
    </div>
  );
}
