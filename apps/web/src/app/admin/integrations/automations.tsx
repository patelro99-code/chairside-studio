"use client";

import { useState, useTransition } from "react";
import type { AutomationState, AutomationStatus } from "@/lib/ops";
import { runAutomationsNow } from "./actions";

const STATE: Record<AutomationState, { label: string; cls: string }> = {
  active: { label: "Active", cls: "bg-ok-soft text-ok" },
  fallback: { label: "Fallback", cls: "bg-parchment text-gold-deep" },
  on_demand: { label: "Ready", cls: "bg-ok-soft text-ok" },
  not_run_yet: { label: "Not run yet", cls: "bg-parchment text-ink/80" },
  waiting: { label: "Waiting on keys", cls: "bg-warn-soft text-warn" },
  overdue: { label: "Overdue", cls: "bg-bad-soft text-bad" },
  failing: { label: "Failing", cls: "bg-bad-soft text-bad" },
};

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }) : "—");

export function Automations({ rows }: { rows: AutomationStatus[] }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2>Background automations</h2>
          <p className="mt-1 text-sm text-slate">What is actually running, from each job&apos;s last heartbeat. Missing keys are named; values are never shown.</p>
        </div>
        <button
          disabled={pending}
          onClick={() => start(async () => setMsg(await runAutomationsNow().then((r) => ({ ok: r.ok, text: r.message }))))}
          className="rounded-full bg-ink px-4 py-1.5 text-sm font-semibold text-surface disabled:opacity-50"
        >
          {pending ? "Running…" : "Run poll + renewal now"}
        </button>
      </div>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p>}
      <table className="mt-4 w-full overflow-hidden rounded-xl border border-line bg-enamel text-sm">
        <thead className="bg-parchment text-left text-slate">
          <tr>
            <th className="px-4 py-2 font-medium">Automation</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 font-medium">Schedule</th>
            <th className="px-4 py-2 font-medium">Last success</th>
            <th className="px-4 py-2 font-medium">Notes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-line align-top" data-automation={r.name} data-state={r.state}>
              <td className="px-4 py-3 font-medium">{r.label}</td>
              <td className="px-4 py-3">
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-[3px] text-[11px] font-semibold ${STATE[r.state].cls}`}><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current opacity-80" />{STATE[r.state].label}</span>
              </td>
              <td className="px-4 py-3 text-slate">{r.schedule}</td>
              <td className="px-4 py-3 text-slate">{when(r.lastOk)}</td>
              <td className="px-4 py-3 text-slate">
                {r.note}
                {r.missing.length > 0 && <span className="mt-1 block font-mono text-xs text-warn">Needs: {r.missing.join(", ")}</span>}
                {r.lastError && (
                  <span className="mt-1 block text-xs text-bad">
                    {when(r.lastErrorAt)}: {r.lastError}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
