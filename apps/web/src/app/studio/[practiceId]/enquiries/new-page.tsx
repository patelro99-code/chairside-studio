"use client";

import { useState, useTransition } from "react";
import { TREATMENTS, type Treatment } from "@chairside/content";
import { newTreatmentPage } from "./actions";

export function NewPage({ practiceId }: { practiceId: string }) {
  const [t, setT] = useState<Treatment>("bonding");
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <select value={t} onChange={(e) => setT(e.target.value as Treatment)} className="h-10 rounded-full border border-line bg-white px-4 text-sm">
        {(Object.keys(TREATMENTS) as Treatment[]).map((k) => (
          <option key={k} value={k}>
            {TREATMENTS[k]}
          </option>
        ))}
      </select>
      <button type="button" disabled={pending} onClick={() => start(async () => void (await newTreatmentPage(practiceId, t)))} className="h-10 rounded-full bg-ink px-5 text-sm font-medium text-surface disabled:opacity-50">
        {pending ? "Drafting…" : "Draft a treatment page"}
      </button>
    </div>
  );
}
