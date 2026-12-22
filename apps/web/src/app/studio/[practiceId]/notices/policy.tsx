"use client";

import { useState, useTransition } from "react";
import { savePracticePolicyAction, withdrawNoticeAction } from "./actions";

export function PolicyForm({ practiceId, initial, canEdit }: { practiceId: string; initial: { red: boolean; amber: boolean }; canEdit: boolean }) {
  const [p, setP] = useState(initial);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (next: typeof p) => {
    setP(next);
    start(async () => setMsg((await savePracticePolicyAction(practiceId, next.red, next.amber)).message));
  };
  const row = "flex items-start justify-between gap-6 py-4";
  return (
    <div className="mt-4 divide-y divide-line border-y border-line">
      <label className={row}>
        <span>
          <span className="block font-medium">Block red items completely</span>
          <span className="text-sm text-slate">Nobody can sign for a red item, even to download it.</span>
        </span>
        <input type="checkbox" disabled={!canEdit || pending} checked={p.red} onChange={(e) => set({ ...p, red: e.target.checked })} className="mt-1 h-5 w-5 accent-ink" />
      </label>
      <label className={row}>
        <span>
          <span className="block font-medium">Block amber items too</span>
          <span className="text-sm text-slate">Everything has to be edited or switched until it&apos;s green.</span>
        </span>
        <input type="checkbox" disabled={!canEdit || pending} checked={p.amber} onChange={(e) => set({ ...p, amber: e.target.checked })} className="mt-1 h-5 w-5 accent-ink" />
      </label>
      {msg && <p className="py-3 text-sm text-slate">{msg}</p>}
    </div>
  );
}

export function WithdrawButton({ practiceId, id }: { practiceId: string; id: string }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return msg ? (
    <span className="text-xs text-slate">{msg}</span>
  ) : (
    <button disabled={pending} onClick={() => start(async () => setMsg((await withdrawNoticeAction(practiceId, id, null)).message))} className="text-xs font-medium text-bad underline underline-offset-2">
      Withdraw
    </button>
  );
}
