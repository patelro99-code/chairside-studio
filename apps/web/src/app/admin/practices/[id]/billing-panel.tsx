"use client";

import { useActionState } from "react";
import { ActionResult } from "@/components/action-result";
import { changeBilling, type ActionState } from "../actions";

export function BillingControls({ practiceId, state, eligible, pro }: { practiceId: string; state: string; eligible: boolean; pro: boolean }) {
  const [s, action, pending] = useActionState<ActionState, FormData>(changeBilling, { ok: false, message: null });
  return (
    <div className="space-y-3">
      {state === "pilot_active" && (
        <form action={action} className="space-y-2" onSubmit={(e) => { if (!confirm("Switch on the £100/month paywall for this practice?")) e.preventDefault(); }}>
          <input type="hidden" name="practiceId" value={practiceId} />
          <input type="hidden" name="action" value="trigger" />
          {!eligible && (
            <label className="flex items-center gap-2 text-xs text-warn">
              <input type="checkbox" name="force" value="on" /> Before day 30: override eligibility
            </label>
          )}
          <button disabled={pending} className="rounded-full bg-ink px-4 py-2 text-sm text-surface disabled:opacity-60">
            Switch on paywall
          </button>
        </form>
      )}
      {state === "conversion_required" && (
        <form action={action} className="flex items-center gap-2">
          <input type="hidden" name="practiceId" value={practiceId} />
          <input type="hidden" name="action" value="extend" />
          <input name="days" type="number" min={1} max={90} defaultValue={14} className="w-20 rounded border border-line px-2 py-1 text-sm" />
          <button disabled={pending} className="rounded-full px-4 py-1.5 ring-1 ring-ink/15 hover:ring-ink/35 text-sm">Extend pilot (days)</button>
        </form>
      )}
      {["pilot_active", "conversion_required", "paid_active", "past_due"].includes(state) && (
        <form action={action} onSubmit={(e) => { if (!confirm("Cancel this practice? They lose access to create content.")) e.preventDefault(); }}>
          <input type="hidden" name="practiceId" value={practiceId} />
          <input type="hidden" name="action" value="cancel" />
          <button disabled={pending} className="text-xs text-bad underline">Cancel practice</button>
        </form>
      )}
      <form action={action} className="flex items-center justify-between gap-3 rounded-xl bg-parchment px-3 py-2 text-sm">
        <input type="hidden" name="practiceId" value={practiceId} />
        <input type="hidden" name="action" value={pro ? "pro_off" : "pro_on"} />
        <span>
          Studio Pro <span className="text-slate/80">· Canva &amp; Adobe Express editing</span>
        </span>
        <button disabled={pending} className={`rounded-full px-3 py-1 text-xs font-medium ${pro ? "bg-ink text-surface" : "ring-1 ring-line"}`}>
          {pro ? "On · switch off" : "Grant"}
        </button>
      </form>
      <ActionResult state={s} />
    </div>
  );
}
