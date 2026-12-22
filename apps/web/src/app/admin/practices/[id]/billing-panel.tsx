"use client";

import { useActionState } from "react";
import { ActionResult } from "@/components/action-result";
import { changeBilling, type ActionState } from "../actions";

export interface BillingFacts {
  state: string;
  trialEndsAt: string | null;
  pilotEndsAt: string | null;
  ceiling: number | null;
  defaultCeiling: number;
  spent: number;
  region: string;
}
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }) : "no end date set");
const gbp = (p: number) => `£${(p / 100).toFixed(2)}`;
const small = "rounded border border-line px-2 py-1 text-sm";
const ghost = "rounded-full px-4 py-1.5 text-sm ring-1 ring-ink/15 hover:ring-ink/35 disabled:opacity-50";

export function BillingControls({ practiceId, facts, today, pro }: { practiceId: string; facts: BillingFacts; today: string; pro: boolean }) {
  const [s, action, pending] = useActionState<ActionState, FormData>(changeBilling, { ok: false, message: null });
  const { state } = facts;
  return (
    <div className="w-full max-w-sm space-y-4">
      <p className="text-sm">
        {state === "trial_active" ? `Free month until ${day(facts.trialEndsAt)}.` : state === "pilot_active" ? `Pilot, free until ${day(facts.pilotEndsAt)}. No prices shown.` : state === "conversion_required" ? "Free period over. They see the subscription screen." : state === "paid_active" ? "Subscribed (Stripe test mode)." : state.replace(/_/g, " ") + "."}
      </p>
      {["trial_active", "pilot_active", "conversion_required"].includes(state) && (
        <form action={action} className="space-y-2 rounded-xl bg-parchment p-3 text-sm">
          <input type="hidden" name="practiceId" value={practiceId} />
          <input type="hidden" name="action" value="start_pilot" />
          <p className="font-medium">{state === "pilot_active" ? "Change the pilot dates" : "Make this the pilot practice"}</p>
          <label className="flex items-center justify-between gap-2">First day<input type="date" name="startsOn" defaultValue={today} className={small} /></label>
          <p className="text-xs text-slate">Free from now, and for the full pilot length from that day. Also sets the country to the UK.</p>
          <button disabled={pending} className={ghost}>{state === "pilot_active" ? "Save dates" : "Start pilot"}</button>
        </form>
      )}
      {["trial_active", "pilot_active"].includes(state) && (
        <form action={action} className="space-y-2" onSubmit={(e) => { if (!confirm("End the free period now? The practice will see the subscription screen.")) e.preventDefault(); }}>
          <input type="hidden" name="practiceId" value={practiceId} />
          <input type="hidden" name="action" value="trigger" />
          <input type="hidden" name="force" value="on" />
          <button disabled={pending} className="text-xs text-slate underline">End the free period now</button>
        </form>
      )}
      <form action={action} className="flex flex-wrap items-center gap-2 text-sm">
        <input type="hidden" name="practiceId" value={practiceId} />
        <input type="hidden" name="action" value="ceiling" />
        <label className="flex items-center gap-2">AI ceiling £<input name="ceiling" type="number" min={0} step="0.01" defaultValue={facts.ceiling === null ? "" : facts.ceiling / 100} placeholder={(facts.defaultCeiling / 100).toFixed(2)} className={`${small} w-24`} /></label>
        <button disabled={pending} className={ghost}>Save</button>
        <span className="w-full text-xs text-slate">{gbp(facts.spent)} of {gbp(facts.ceiling ?? facts.defaultCeiling)} used this month (estimated). Leave blank for the standard amount.</span>
      </form>
      <form action={action} className="flex items-center gap-2 text-sm">
        <input type="hidden" name="practiceId" value={practiceId} />
        <input type="hidden" name="action" value="region" />
        <label className="flex items-center gap-2">Country
          <select name="region" defaultValue={facts.region} className={small}>
            {[["uk", "United Kingdom"], ["eu", "Portugal"], ["br", "Brazil"], ["us", "United States"], ["au", "Australia"], ["global", "Not set"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <button disabled={pending} className={ghost}>Save</button>
      </form>
      {state === "conversion_required" && (
        <form action={action} className="flex items-center gap-2">
          <input type="hidden" name="practiceId" value={practiceId} />
          <input type="hidden" name="action" value="extend" />
          <input name="days" type="number" min={1} max={90} defaultValue={14} className="w-20 rounded border border-line px-2 py-1 text-sm" />
          <button disabled={pending} className="rounded-full px-4 py-1.5 ring-1 ring-ink/15 hover:ring-ink/35 text-sm">Extend pilot (days)</button>
        </form>
      )}
      {["trial_active", "pilot_active", "conversion_required", "paid_active", "past_due"].includes(state) && (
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
          Studio Pro <span className="text-slate/80">· higher AI allowances</span>
        </span>
        <button disabled={pending} className={`rounded-full px-3 py-1 text-xs font-medium ${pro ? "bg-ink text-surface" : "ring-1 ring-line"}`}>
          {pro ? "On · switch off" : "Grant"}
        </button>
      </form>
      <ActionResult state={s} />
    </div>
  );
}
