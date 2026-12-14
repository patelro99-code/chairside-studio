"use client";

import { useActionState } from "react";
import { CONTACT_WINDOWS, FORM_NOTICE, TREATMENTS, type Treatment } from "@chairside/content";
import { sendEnquiry } from "./actions";

const field = "mt-1.5 w-full rounded-xl border border-line bg-white px-4 py-3 text-[15px] text-ink outline-none focus:border-ink/40 focus:ring-2 focus:ring-ink/10";

export function EnquiryForm(p: { page: string; via: string | null; channel: string | null; treatment: Treatment; practiceName: string; buttonBg: string }) {
  const [state, action, pending] = useActionState(sendEnquiry, null);
  const v = state && !state.ok ? state.values : undefined;
  if (state?.ok) {
    return (
      <div className="rounded-2xl border border-line bg-white p-8" role="status">
        <h2 className="font-display text-3xl font-light text-ink">Thank you</h2>
        <p className="mt-3 text-slate">Your enquiry has reached {p.practiceName}. Reception will be in touch at the time you chose.</p>
      </div>
    );
  }
  return (
    <form key={v ? JSON.stringify(v) : "blank"} action={action} className="rounded-2xl border border-line bg-white p-6 sm:p-8" noValidate>
      <input type="hidden" name="page" value={p.page} />
      {p.via && <input type="hidden" name="via" value={p.via} />}
      {p.channel && <input type="hidden" name="c" value={p.channel} />}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Company
          <input name="company" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <h2 className="font-display text-3xl font-light text-ink">Ask about a consultation</h2>
      <p className="mt-2 text-sm text-slate">{FORM_NOTICE}</p>

      <div className="mt-6 grid gap-5">
        <label className="block text-sm font-medium text-ink">
          Your name
          <input name="name" required autoComplete="name" defaultValue={v?.name} className={field} />
        </label>
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block text-sm font-medium text-ink">
            Phone
            <input name="phone" type="tel" autoComplete="tel" defaultValue={v?.phone} className={field} />
          </label>
          <label className="block text-sm font-medium text-ink">
            Email
            <input name="email" type="email" autoComplete="email" defaultValue={v?.email} className={field} />
          </label>
        </div>
        <p className="-mt-2 text-xs text-slate">Give at least one, so reception can reach you.</p>
        <label className="block text-sm font-medium text-ink">
          Treatment you&apos;re asking about
          <select name="treatment" defaultValue={v?.treatment || p.treatment} className={field}>
            {(Object.keys(TREATMENTS) as Treatment[]).map((t) => (
              <option key={t} value={t}>
                {TREATMENTS[t]}
              </option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend className="text-sm font-medium text-ink">Best time to contact you</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {Object.entries(CONTACT_WINDOWS).map(([k, label]) => (
              <label key={k} className="cursor-pointer rounded-full border border-line px-4 py-2 text-sm text-slate has-[:checked]:border-ink has-[:checked]:text-ink">
                <input type="radio" name="window" value={k} defaultChecked={k === (v?.window ?? "any")} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="text-sm font-medium text-ink">Are you already a patient here?</legend>
          <div className="mt-2 flex gap-2">
            {[
              ["no", "No"],
              ["yes", "Yes"],
            ].map(([k, label]) => (
              <label key={k} className="cursor-pointer rounded-full border border-line px-4 py-2 text-sm text-slate has-[:checked]:border-ink has-[:checked]:text-ink">
                <input type="radio" name="existing" value={k} defaultChecked={k === (v?.existing ?? "no")} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-start gap-3 text-sm text-ink">
          <input type="checkbox" name="consent" defaultChecked={v?.consent} className="mt-0.5 h-4 w-4 shrink-0 accent-ink" />
          <span>
            I agree that {p.practiceName} may contact me about this enquiry using the details above. They won&apos;t be used for marketing, and are deleted when no longer
            needed.
          </span>
        </label>
      </div>

      {state && !state.ok && (
        <p className="mt-5 rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad" role="alert">
          {state.message}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        style={{ backgroundColor: p.buttonBg, color: "#FFFFFF" }}
        className="mt-6 h-12 w-full rounded-full text-[15px] font-semibold transition hover:opacity-90 disabled:opacity-50 sm:w-auto sm:px-10"
      >
        {pending ? "Sending…" : "Send enquiry"}
      </button>
    </form>
  );
}
