"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { QueueRow } from "@/lib/edit-requests";
import { respondToRequest } from "./actions";

const LABEL: Record<string, string> = { open: "Open", in_progress: "In progress", done: "Done", declined: "Declined" };

export function RequestRow({ row }: { row: QueueRow }) {
  const [reply, setReply] = useState(row.response ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const set = (status: string) =>
    start(async () => {
      const r = await respondToRequest({ id: row.id, status, response: reply });
      setMsg({ ok: r.ok, text: r.message });
    });
  const done = row.status === "done" || row.status === "declined";
  return (
    <li className="rounded-lg border border-stone-200 bg-white p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <Link href={`/admin/practices/${row.practiceId}`} className="font-semibold hover:underline">
            {row.practiceName}
          </Link>
          {row.kitTitle && <span className="text-stone-500"> · {row.kitTitle}</span>}
        </div>
        <span className="text-xs text-stone-500">
          {LABEL[row.status]} · {new Date(row.createdAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}
        </span>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-stone-800">{row.note}</p>
      {done ? (
        row.response && <p className="mt-2 text-stone-600">Reply: {row.response}</p>
      ) : (
        <div className="mt-3 space-y-2">
          <textarea value={reply} onChange={(e) => setReply(e.target.value)} maxLength={1000} rows={2} placeholder="Reply to the practice (shown on their campaign card)" className="w-full rounded-md border border-stone-300 px-3 py-2" />
          <div className="flex flex-wrap gap-2">
            {row.status === "open" && (
              <button disabled={pending} onClick={() => set("in_progress")} className="rounded-md border border-stone-300 px-3 py-1.5 disabled:opacity-50">
                Start
              </button>
            )}
            <button disabled={pending} onClick={() => set("done")} className="rounded-md bg-stone-900 px-3 py-1.5 text-white disabled:opacity-50">
              Mark done
            </button>
            <button disabled={pending} onClick={() => set("declined")} className="rounded-md px-3 py-1.5 text-rose-700 hover:bg-rose-50 disabled:opacity-50">
              Decline
            </button>
            {msg && <span className={msg.ok ? "text-emerald-700" : "text-rose-700"}>{msg.text}</span>}
          </div>
        </div>
      )}
    </li>
  );
}
