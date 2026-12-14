"use client";

import { useState, useTransition } from "react";
import { TREATMENTS, type Treatment } from "@chairside/content";
import { savePracticePhone, saveTreatmentValues } from "./actions";

const field = "mt-1.5 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-ink/40";

export function PhoneForm({ practiceId, phone }: { practiceId: string; phone: string | null }) {
  const [v, setV] = useState(phone ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await savePracticePhone(practiceId, v);
          setMsg({ ok: r.ok, text: r.message });
        });
      }}
    >
      <label className="block min-w-[14rem] text-sm font-medium text-ink">
        Practice phone (shown in the emergency notice)
        <input value={v} onChange={(e) => setV(e.target.value)} inputMode="tel" className={field} placeholder="01234 567890" />
      </label>
      <button disabled={pending} className="h-10 rounded-full bg-ink px-5 text-sm font-medium text-surface disabled:opacity-50">
        Save
      </button>
      {msg && <p className={`w-full text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p>}
    </form>
  );
}

export function ValuesForm({ practiceId, values }: { practiceId: string; values: Partial<Record<Treatment, number>> }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(Object.keys(TREATMENTS).map((t) => [t, values[t as Treatment] !== undefined ? String((values[t as Treatment] as number) / 100) : ""])));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await saveTreatmentValues(practiceId, v);
          setMsg({ ok: r.ok, text: r.message });
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(Object.keys(TREATMENTS) as Treatment[]).map((t) => (
          <label key={t} className="block text-sm font-medium text-ink">
            {TREATMENTS[t]} (£)
            <input value={v[t]} onChange={(e) => setV({ ...v, [t]: e.target.value })} inputMode="decimal" className={field} placeholder="Typical fee" />
          </label>
        ))}
      </div>
      <button disabled={pending} className="mt-4 h-10 rounded-full bg-ink px-5 text-sm font-medium text-surface disabled:opacity-50">
        Save values
      </button>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p>}
    </form>
  );
}
