"use client";

import { useActionState, useEffect, useState } from "react";
import { scheduleItem, type ScheduleState } from "./actions";

export function ScheduleForm({ practiceId, itemId, caption, platforms }: { practiceId: string; itemId: string; caption: string; platforms: Array<{ key: string; label: string }> }) {
  const [state, action, pending] = useActionState<ScheduleState, FormData>(scheduleItem.bind(null, practiceId), { ok: false, message: null });
  const [text, setText] = useState(caption);
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(new Date().getTimezoneOffset()), []);
  const tomorrow = new Date(Date.now() + 86400_000);
  tomorrow.setHours(9, 0, 0, 0);
  const local = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

  return (
    <form action={action} className="space-y-3 rounded-lg border border-stone-200 bg-white p-4 text-sm">
      <h3 className="font-semibold">Schedule</h3>
      <input type="hidden" name="itemId" value={itemId} />
      <input type="hidden" name="offset" value={offset} />
      <div className="flex flex-wrap gap-2">
        {platforms.map((p) => (
          <label key={p.key} className="flex items-center gap-1 rounded border border-stone-200 px-2 py-1 text-xs">
            <input type="checkbox" name="platforms" value={p.key} defaultChecked={p.key === "instagram" || p.key === "facebook"} />
            {p.label}
          </label>
        ))}
      </div>
      <textarea name="caption" rows={5} value={text} onChange={(e) => setText(e.target.value)} className="w-full rounded-md border border-stone-300 px-2 py-1.5 text-xs" />
      <p className="text-[11px] text-stone-500">{text.length} characters</p>
      <input type="datetime-local" name="when" defaultValue={local} className="rounded-md border border-stone-300 px-2 py-1.5 text-xs" />
      <button disabled={pending} className="block rounded-md bg-brand px-3 py-1.5 text-xs text-white disabled:opacity-60">
        {pending ? "Scheduling…" : "Schedule post"}
      </button>
      {state.message && <p className="text-xs text-red-700">{state.message}</p>}
    </form>
  );
}
