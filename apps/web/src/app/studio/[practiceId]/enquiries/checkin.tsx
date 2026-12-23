"use client";

import { useState, useTransition } from "react";
import { canMoveEnquiry, CHECKIN_ACTIONS, STAGE_LABELS, telHref, type EnquiryStage } from "@chairside/content";
import { moveEnquiry } from "./actions";

export interface CheckinRow {
  id: string;
  when: string;
  stage: EnquiryStage;
  treatment: string;
  source: string;
  window: string;
  existing: boolean;
  name: string | null;
  phone: string | null;
  email: string | null;
}

const MORE: EnquiryStage[] = ["contacted", "consult_attended", "treatment_accepted", "no_show"];

export function Checkin({ practiceId, rows }: { practiceId: string; rows: CheckinRow[] }) {
  if (!rows.length) return <p className="mt-6 text-slate">Nothing to log. New enquiries from your treatment pages appear here.</p>;
  return (
    <ul className="mt-6 divide-y divide-line border-y border-line">
      {rows.map((r) => (
        <Row key={r.id} practiceId={practiceId} r={r} />
      ))}
    </ul>
  );
}

function Row({ practiceId, r }: { practiceId: string; r: CheckinRow }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmErase, setConfirmErase] = useState(false);
  const go = (to: EnquiryStage) =>
    start(async () => {
      const res = await moveEnquiry(practiceId, r.id, to);
      setMsg({ ok: res.ok, text: res.message });
      setConfirmErase(false);
    });
  return (
    <li className="grid gap-4 py-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
      <div className="min-w-0">
        <p className="font-medium text-ink">
          {r.name ?? "Contact details unavailable"}
          <span className="ml-2 text-sm font-normal text-slate">
            {r.treatment} · {STAGE_LABELS[r.stage]}
          </span>
        </p>
        <p className="mt-1 text-sm text-slate">
          {r.phone && (
            <a href={telHref(r.phone)} className="font-medium text-ink underline underline-offset-4">
              {r.phone}
            </a>
          )}
          {r.phone && r.email ? " · " : ""}
          {r.email ?? (r.phone ? "" : "No contact details")} · {r.window} · {r.existing ? "existing patient" : "new patient"}
        </p>
        <p className="mt-1 text-xs text-slate/80">
          {r.when} · {r.source}
        </p>
        {msg && <p className={`mt-2 text-sm ${msg.ok ? "text-ok" : "text-bad"}`}>{msg.text}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {CHECKIN_ACTIONS.filter((a) => canMoveEnquiry(r.stage, a.stage)).map((a) => (
          <button
            key={a.key}
            type="button"
            disabled={pending}
            onClick={() => go(a.stage)}
            className={`h-9 rounded-full px-4 text-sm font-medium disabled:opacity-50 ${a.key === "not_proceeding" ? "text-slate ring-1 ring-line hover:ring-ink/30" : "bg-ink text-surface hover:bg-ink/90"}`}
          >
            {a.label}
          </button>
        ))}
        <details className="relative">
          <summary className="grid h-9 cursor-pointer list-none place-items-center rounded-full px-3 text-sm text-slate ring-1 ring-line hover:ring-ink/30 [&::-webkit-details-marker]:hidden">More</summary>
          <div className="absolute right-0 z-20 mt-2 w-56 rounded-2xl bg-enamel p-1.5 text-sm shadow-[0_24px_48px_-24px_rgba(27,37,51,0.35)] ring-1 ring-line">
            {MORE.filter((s) => canMoveEnquiry(r.stage, s)).map((s) => (
              <button key={s} type="button" disabled={pending} onClick={() => go(s)} className="block w-full rounded-xl px-3 py-2 text-left hover:bg-parchment">
                {STAGE_LABELS[s]}
              </button>
            ))}
            {confirmErase ? (
              <button type="button" disabled={pending} onClick={() => go("erased")} className="block w-full rounded-xl px-3 py-2 text-left text-bad hover:bg-bad-soft">
                Confirm: erase contact details for good
              </button>
            ) : (
              <button type="button" onClick={() => setConfirmErase(true)} className="block w-full rounded-xl px-3 py-2 text-left text-bad hover:bg-bad-soft">
                Erase contact details
              </button>
            )}
          </div>
        </details>
      </div>
    </li>
  );
}
