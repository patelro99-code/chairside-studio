"use client";

import { useActionState } from "react";
import { ActionResult } from "@/components/action-result";
import { setPipeline, type ActionState } from "../actions";

export interface Quota {
  cap: number;
  used: number;
  remaining: number;
  paused: boolean;
  resets_at: string;
}

/** Founder control: campaigns per week (cost control) and pause. */
export function PipelineControls({ practiceId, quota, waiting }: { practiceId: string; quota: Quota; waiting: { consent: number; capped: number } }) {
  const [s, action, pending] = useActionState<ActionState, FormData>(setPipeline, { ok: false, message: null });
  const pct = quota.cap ? Math.min(100, Math.round((quota.used / quota.cap) * 100)) : 100;
  const resets = new Date(quota.resets_at).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London" });
  return (
    <section className="rounded-3xl bg-white p-5 ring-1 ring-line">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">Campaigns this week</h2>
          <p className="mt-1 text-sm text-stone-500">
            {quota.paused ? "Paused · " : ""}
            {quota.used} of {quota.cap} used · {quota.remaining} left · resets {resets}
          </p>
          <div className="mt-2 h-1.5 w-56 overflow-hidden rounded-full bg-stone-100">
            <div className={`h-full rounded-full ${quota.paused ? "bg-stone-400" : pct >= 100 ? "bg-rose-500" : pct >= 80 ? "bg-amber-500" : "bg-ink"}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-2 text-xs text-stone-500">
            {waiting.consent} case{waiting.consent === 1 ? "" : "s"} waiting for consent · {waiting.capped} ready but held by the limit
          </p>
        </div>
        <form action={action} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="practiceId" value={practiceId} />
          <label className="text-xs text-stone-500">
            Weekly limit
            <input name="cap" type="number" min={0} max={100} defaultValue={quota.cap} className="mt-1 block h-9 w-20 px-2 text-sm text-ink" />
          </label>
          <label className="flex h-9 items-center gap-2 text-sm">
            <input type="hidden" name="paused" value="off" />
            <input type="checkbox" name="paused" value="on" defaultChecked={quota.paused} className="h-4 w-4" />
            Pause
          </label>
          <button disabled={pending} className="h-9 rounded-full bg-ink px-4 text-sm font-medium text-white disabled:opacity-50">
            Save
          </button>
        </form>
      </div>
      <ActionResult state={s} />
    </section>
  );
}
