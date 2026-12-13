"use client";

import { useState, useTransition } from "react";
import type { AutomationState, AutomationStatus } from "@/lib/ops";
import { runAutomationsNow } from "./actions";

const STATE: Record<AutomationState, { label: string; cls: string }> = {
  active: { label: "Active", cls: "bg-green-100 text-green-800" },
  fallback: { label: "Fallback", cls: "bg-sky-100 text-sky-800" },
  on_demand: { label: "Ready", cls: "bg-green-50 text-green-800" },
  not_run_yet: { label: "Not run yet", cls: "bg-stone-100 text-stone-700" },
  waiting: { label: "Waiting on keys", cls: "bg-amber-100 text-amber-900" },
  overdue: { label: "Overdue", cls: "bg-red-100 text-red-800" },
  failing: { label: "Failing", cls: "bg-red-100 text-red-800" },
};

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }) : "—");

export function Automations({ rows }: { rows: AutomationStatus[] }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Background automations</h2>
          <p className="mt-1 text-sm text-stone-600">What is actually running, from each job&apos;s last heartbeat. Missing keys are named; values are never shown.</p>
        </div>
        <button
          disabled={pending}
          onClick={() => start(async () => setMsg(await runAutomationsNow().then((r) => ({ ok: r.ok, text: r.message }))))}
          className="rounded-md bg-stone-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
        >
          {pending ? "Running…" : "Run poll + renewal now"}
        </button>
      </div>
      {msg && <p className={`mt-2 text-sm ${msg.ok ? "text-green-800" : "text-red-700"}`}>{msg.text}</p>}
      <table className="mt-4 w-full overflow-hidden rounded-lg border border-stone-200 bg-white text-sm">
        <thead className="bg-stone-100 text-left text-stone-600">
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
            <tr key={r.name} className="border-t border-stone-100 align-top" data-automation={r.name} data-state={r.state}>
              <td className="px-4 py-3 font-medium">{r.label}</td>
              <td className="px-4 py-3">
                <span className={`rounded px-2 py-0.5 text-xs ${STATE[r.state].cls}`}>{STATE[r.state].label}</span>
              </td>
              <td className="px-4 py-3 text-stone-600">{r.schedule}</td>
              <td className="px-4 py-3 text-stone-600">{when(r.lastOk)}</td>
              <td className="px-4 py-3 text-stone-600">
                {r.note}
                {r.missing.length > 0 && <span className="mt-1 block font-mono text-xs text-amber-900">Needs: {r.missing.join(", ")}</span>}
                {r.lastError && (
                  <span className="mt-1 block text-xs text-red-700">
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
