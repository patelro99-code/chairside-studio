"use client";

import { useState, useTransition } from "react";
import { CONSENT_CHANNEL_LABEL, CONSENT_CHANNELS, type ConsentChannel } from "@chairside/content/consent";
import { signedOnProblem, ukToday as today } from "@/lib/consent-date";
import { confirmCaseConsent, declineCase } from "./actions";


/** SHA-256 of the consent scan, computed in the browser: the document itself is never uploaded. */
async function fingerprint(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function ConsentForm({ onSubmit, onCancel, pending }: { onSubmit: (f: { channels: ConsentChannel[]; fullFace: boolean; photosCheckedNoFullFace: boolean; signedOn: string; expiresOn: string | null; documentSha256: string | null }) => void; onCancel: () => void; pending: boolean }) {
  const [channels, setChannels] = useState<ConsentChannel[]>([]);
  const [fullFace, setFullFace] = useState(false);
  const [checked, setChecked] = useState(false);
  const [signedOn, setSignedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [doc, setDoc] = useState<{ name: string; hash: string } | null>(null);
  const toggle = (c: ConsentChannel) => setChannels((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]));
  return (
    <div className="w-full space-y-3 rounded-2xl bg-parchment p-4 text-sm">
      <fieldset>
        <legend className="text-xs font-medium text-slate">The patient agreed their photos can be used for</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {CONSENT_CHANNELS.map((c) => (
            <label key={c} className={`cursor-pointer rounded-full px-3 py-1.5 text-xs ring-1 ${channels.includes(c) ? "bg-ink text-surface ring-ink" : "bg-enamel text-ink/80 ring-line"}`}>
              <input type="checkbox" className="sr-only" checked={channels.includes(c)} onChange={() => toggle(c)} />
              {CONSENT_CHANNEL_LABEL[c]}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-start gap-2 text-xs text-ink/80">
        <input type="checkbox" checked={fullFace} onChange={(e) => setFullFace(e.target.checked)} className="mt-0.5" />
        The consent covers photos where the patient&apos;s full face is visible
      </label>
      {!fullFace && (
        <label className="flex items-start gap-2 text-xs text-ink/80">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-0.5" />
          I&apos;ve checked these photos: they show teeth, lips or the lower face only, never a full face
        </label>
      )}
      <div className="flex flex-wrap gap-4 text-xs text-slate">
        <label className="flex items-center gap-2">
          Signed on
          <input type="date" required value={signedOn} max={today()} onChange={(e) => setSignedOn(e.target.value)} className="rounded-lg border border-line bg-enamel px-2 py-1" />
        </label>
        <label className="flex items-center gap-2">
          Expires (optional)
          <input type="date" value={expiresOn} min={today()} onChange={(e) => setExpiresOn(e.target.value)} className="rounded-lg border border-line bg-enamel px-2 py-1" />
        </label>
        <label className="flex items-center gap-2">
          Consent form scan (optional)
          <input
            type="file"
            accept="application/pdf,image/*"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              setDoc(f ? { name: f.name, hash: await fingerprint(f) } : null);
            }}
            className="text-xs"
          />
        </label>
      </div>
      <p className="text-[11px] text-slate/80">
        {doc ? `Fingerprinted ${doc.name}; the file stays on your device. ` : "Without a scan we fingerprint your attestation instead. "}
        Patients can withdraw at any time from the campaign card.
      </p>
      <div className="flex gap-2">
        <button
          disabled={pending || Boolean(signedOnProblem(signedOn))}
          onClick={() => onSubmit({ channels, fullFace, photosCheckedNoFullFace: checked, signedOn, expiresOn: expiresOn || null, documentSha256: doc?.hash ?? null })}
          className="h-9 rounded-full bg-ink px-4 text-xs font-medium text-surface disabled:opacity-50"
        >
          Record consent
        </button>
        <button onClick={onCancel} className="h-9 rounded-full px-3 text-xs text-slate/80 hover:bg-parchment">
          Cancel
        </button>
        {signedOnProblem(signedOn) && <span className="self-center text-xs text-slate">{signedOnProblem(signedOn)}</span>}
      </div>
    </div>
  );
}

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
  const [form, setForm] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const waiting = cases.filter((c) => !done[c.id]);
  if (!cases.length) return null;
  const thumb = (id: string) => `/app/${practiceId}/media/file/${id}/thumb`;

  return (
    <section className="mt-10 rounded-2xl bg-enamel ring-1 ring-line">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-5 py-4 text-left">
        <span className="flex items-center gap-3 text-sm">
          <span className="h-2 w-2 rounded-full bg-warn" />
          <span className="font-medium">
            {waiting.length} case{waiting.length === 1 ? "" : "s"} waiting for patient consent
          </span>
          <span className="hidden text-slate/80 sm:inline">· nothing is made from these until a clinician confirms</span>
        </span>
        <span className="text-xs text-slate/80">{open ? "Hide" : "Review"}</span>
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
                    <figcaption className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[9px] font-semibold uppercase tracking-wide text-surface">{i === 0 ? "Before" : "After"}</figcaption>
                  </figure>
                ))}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{c.title}</p>
                <p className="text-xs text-slate/80">
                  {c.before.length} before · {c.after.length} after · photos locked: crop only, no retouching
                </p>
                {done[c.id] && <p className="mt-1 text-xs text-ok">{done[c.id]}</p>}
                {errors[c.id] && <p className="mt-1 text-xs text-bad">{errors[c.id]}</p>}
              </div>
              {!done[c.id] &&
                (canConfirm ? (
                  <div className="flex gap-2">
                    <button disabled={pending} onClick={() => setForm(c.id)} className="h-9 rounded-full bg-ink px-4 text-xs font-medium text-surface disabled:opacity-50">
                      Record consent
                    </button>
                    <button disabled={pending} onClick={() =>
                        start(async () => {
                          const r = await declineCase(practiceId, c.id);
                          setDone((d) => ({ ...d, [c.id]: r.message }));
                        })
                      } className="h-9 rounded-full px-3 text-xs text-slate/80 hover:bg-parchment">
                      Not for marketing
                    </button>
                  </div>
                ) : (
                  <span className="text-xs text-slate/80">A clinician needs to confirm</span>
                ))}
              {form === c.id && !done[c.id] && (
                <ConsentForm
                  pending={pending}
                  onCancel={() => setForm(null)}
                  onSubmit={(f) =>
                    start(async () => {
                      const r = await confirmCaseConsent(practiceId, c.id, f);
                      if (r.ok) {
                        setDone((d) => ({ ...d, [c.id]: r.message }));
                        setForm(null);
                      } else setErrors((e) => ({ ...e, [c.id]: r.message }));
                    })
                  }
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
