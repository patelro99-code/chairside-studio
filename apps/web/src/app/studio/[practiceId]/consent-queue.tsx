"use client";

import { useState, useTransition } from "react";
import { confirmCaseConsent, declineCase } from "./actions";

export interface ConsentCase {
  id: string;
  title: string;
  before: string[];
  after: string[];
}

/** Clinical cases held at the consent gate. Non-clinical content is never shown here or held. */
export function ConsentQueue({ practiceId, cases, canConfirm }: { practiceId: string; cases: ConsentCase[]; canConfirm: boolean }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const waiting = cases.filter((c) => !done[c.id]);
  if (!cases.length) return null;
  const thumb = (id: string) => `/app/${practiceId}/media/file/${id}/thumb`;

  return (
    <section className="mt-10 rounded-3xl bg-white ring-1 ring-line">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-5 py-4 text-left">
        <span className="flex items-center gap-3 text-sm">
          <span className="h-2 w-2 rounded-full bg-amber-500" />
          <span className="font-medium">
            {waiting.length} case{waiting.length === 1 ? "" : "s"} waiting for patient consent
          </span>
          <span className="hidden text-stone-500 sm:inline">· nothing is made from these until a clinician confirms</span>
        </span>
        <span className="text-xs text-stone-500">{open ? "Hide" : "Review"}</span>
      </button>
      {open && (
        <ul className="divide-y divide-line border-t border-line">
          {cases.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
              <div className="flex gap-1.5">
                {[...c.before.slice(0, 1), ...c.after.slice(0, 1)].map((id, i) => (
                  <figure key={id} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={thumb(id)} alt={i === 0 ? "Before" : "After"} className="h-16 w-16 rounded-xl object-cover" />
                    <figcaption className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[9px] font-semibold uppercase tracking-wide text-white">{i === 0 ? "Before" : "After"}</figcaption>
                  </figure>
                ))}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{c.title}</p>
                <p className="text-xs text-stone-500">
                  {c.before.length} before · {c.after.length} after · photos locked: crop only, no retouching
                </p>
                {done[c.id] && <p className="mt-1 text-xs text-emerald-700">{done[c.id]}</p>}
              </div>
              {!done[c.id] &&
                (canConfirm ? (
                  <div className="flex gap-2">
                    <button
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const r = await confirmCaseConsent(practiceId, c.id);
                          setDone((d) => ({ ...d, [c.id]: r.message }));
                        })
                      }
                      className="h-9 rounded-full bg-ink px-4 text-xs font-medium text-white disabled:opacity-50"
                    >
                      I hold written consent
                    </button>
                    <button disabled={pending} onClick={() =>
                        start(async () => {
                          const r = await declineCase(practiceId, c.id);
                          setDone((d) => ({ ...d, [c.id]: r.message }));
                        })
                      } className="h-9 rounded-full px-3 text-xs text-stone-500 hover:bg-stone-100">
                      Not for marketing
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-stone-500">A clinician needs to confirm</span>
                ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
