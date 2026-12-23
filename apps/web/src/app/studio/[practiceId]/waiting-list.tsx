"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { Flag } from "@/lib/waiting";
import { dismissAsset, undoDismiss } from "./actions";

export interface WaitingDesign {
  id: string;
  title: string;
  format: string;
  flag: Flag;
  status: string;
}

const TONE: Record<Flag, string> = { red: "bg-bad-soft text-bad", amber: "bg-warn-soft text-warn", green: "bg-parchment text-ink" };

/** Single designs waiting for a decision, flagged ones first. Dismissing one can be undone. */
export function WaitingList({ practiceId, designs, more, canDismiss }: { practiceId: string; designs: WaitingDesign[]; /** How many more are waiting than are shown. */ more: number; canDismiss: boolean }) {
  const [gone, setGone] = useState<{ id: string; title: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="mt-6">
      {gone && (
        <p role="status" className="mb-3 flex flex-wrap items-center gap-3 text-sm text-slate">
          Dismissed “{gone.title}”.
          <button type="button" disabled={pending} onClick={() => start(async () => { await undoDismiss(practiceId, gone.id); setGone(null); })} className="min-h-11 px-2 font-medium text-ink underline underline-offset-4">
            Undo
          </button>
        </p>
      )}
      {designs.length > 0 && (
        <ul className="divide-y divide-line rounded-2xl border border-line bg-enamel">
          {designs.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 text-sm">
              <span className="min-w-0 flex-1 basis-60">
                <Link href={`/app/${practiceId}/content/${d.id}`} className="font-medium text-ink underline-offset-4 hover:underline">
                  {d.title}
                </Link>
                <span className="block text-xs text-slate">{d.format}</span>
              </span>
              <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${TONE[d.flag]}`}>{d.status}</span>
              <Link href={`/app/${practiceId}/content/${d.id}`} aria-label={`Review ${d.title}, ${d.format}`} className="inline-flex min-h-11 items-center rounded-full bg-ink px-5 font-semibold text-surface hover:bg-ink/90">
                Review
              </Link>
              {canDismiss && (
                <button type="button" disabled={pending} aria-label={`Dismiss ${d.title}, ${d.format}`} onClick={() => start(async () => { await dismissAsset(practiceId, d.id); setGone({ id: d.id, title: d.title }); })} className="ml-2 min-h-11 px-2 text-xs text-slate underline underline-offset-4 hover:text-ink">
                  Dismiss
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <Link href={`/app/${practiceId}/content`} className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-ink underline underline-offset-4">
          See {more} more in your content list
        </Link>
      )}
    </div>
  );
}
