"use client";

import { PrivacyLink } from "@/components/privacy-link";
import { useSend } from "@/components/use-send";
import { requestPilot, type PilotState } from "./pilot-actions";

const START: PilotState = { ok: false, message: null };
const FAILED: PilotState = { ok: false, message: "Not sent. Your answers are still here. Check your connection and try again." };

export function PilotForm() {
  const { state: s, formAction, onSubmit, pending } = useSend<PilotState>(requestPilot, START, FAILED);
  if (s.ok)
    return (
      <p role="status" className="rounded-2xl border border-accent/40 px-5 py-4 font-display text-2xl text-surface">
        {s.message}
      </p>
    );
  const input = "mt-1.5 w-full rounded-xl border bg-white/[0.04] px-4 py-3 text-[0.9375rem] text-surface transition focus:bg-white/[0.07]";
  const label = "block text-sm font-medium text-surface";
  return (
    <form action={formAction} onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
      <label className={label}>
        Your name
        <input name="name" required minLength={2} className={input} autoComplete="name" />
      </label>
      <label className={label}>
        Practice name
        <input name="practice" required minLength={2} className={input} autoComplete="organization" />
      </label>
      <label className={label}>
        Work email
        <input name="email" type="email" required className={input} autoComplete="email" />
      </label>
      <label className={label}>
        Your role
        <select name="role" className={input} defaultValue="Practice owner">
          <option className="text-stone-900">Practice owner</option>
          <option className="text-stone-900">Associate dentist</option>
          <option className="text-stone-900">Practice manager</option>
          <option className="text-stone-900">Marketing lead</option>
        </select>
      </label>
      <div className="hidden" aria-hidden="true">
        <label>
          Leave this empty
          <input name="q7x" tabIndex={-1} autoComplete="off" data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other" />
        </label>
      </div>
      <label className={`${label} sm:col-span-2`}>
        Anything we should know? (optional)
        <textarea name="message" rows={2} maxLength={1000} className={input} />
      </label>
      {/* Privacy link for this form goes here: see components/privacy-link.tsx */}
      <PrivacyLink form="invitation" className="text-surface sm:col-span-2" />
      <button disabled={pending} className="rounded-full bg-accent px-6 py-3.5 font-semibold text-ink transition hover:brightness-105 disabled:opacity-60 sm:col-span-2">
        {pending ? "Sending…" : "Request an invitation"}
      </button>
      {s.message && (
        <p role="alert" className="text-sm text-[#f3d9d4] sm:col-span-2">
          {s.message}
        </p>
      )}
    </form>
  );
}
