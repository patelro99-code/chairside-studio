"use client";

import { useActionState } from "react";
import { requestPilot, type PilotState } from "./pilot-actions";

export function PilotForm() {
  const [s, action, pending] = useActionState<PilotState, FormData>(requestPilot, { ok: false, message: null });
  if (s.ok) return <p className="rounded-2xl border border-accent/40 px-5 py-4 font-display text-2xl text-surface">{s.message}</p>;
  const input = "w-full rounded-xl border border-white/15 bg-white/[0.04] px-4 py-3 text-[15px] text-surface placeholder:text-surface/45 outline-none transition focus:border-accent focus:bg-white/[0.07]";
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      <input name="name" required minLength={2} placeholder="Your name" className={input} autoComplete="name" />
      <input name="practice" required minLength={2} placeholder="Practice name" className={input} autoComplete="organization" />
      <input name="email" type="email" required placeholder="Work email" className={input} autoComplete="email" />
      <select name="role" className={input} defaultValue="Practice owner">
        <option className="text-stone-900">Practice owner</option>
        <option className="text-stone-900">Associate dentist</option>
        <option className="text-stone-900">Practice manager</option>
        <option className="text-stone-900">Marketing lead</option>
      </select>
      <input name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden />
      <textarea name="message" rows={2} placeholder="Anything we should know? (optional)" className={`${input} sm:col-span-2`} />
      <button disabled={pending} className="rounded-full bg-accent px-6 py-3.5 font-semibold text-ink transition hover:brightness-105 disabled:opacity-60 sm:col-span-2">
        {pending ? "Sending…" : "Request an invitation"}
      </button>
      {s.message && <p className="text-sm text-[#f3d9d4] sm:col-span-2">{s.message}</p>}
    </form>
  );
}
