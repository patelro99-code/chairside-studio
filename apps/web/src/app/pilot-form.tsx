"use client";

import { useActionState } from "react";
import { requestPilot, type PilotState } from "./pilot-actions";

export function PilotForm() {
  const [s, action, pending] = useActionState<PilotState, FormData>(requestPilot, { ok: false, message: null });
  if (s.ok) return <p className="rounded-2xl bg-white/15 px-5 py-4 text-lg font-medium text-white">{s.message}</p>;
  const input = "w-full rounded-xl border border-white/30 bg-white/10 px-4 py-3 text-white placeholder:text-white/60 outline-none focus:border-white focus:bg-white/20";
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
      <button disabled={pending} className="rounded-xl bg-white px-6 py-3 font-semibold text-indigo-700 shadow-lg transition hover:bg-amber-50 disabled:opacity-60 sm:col-span-2">
        {pending ? "Sending…" : "Request an invitation"}
      </button>
      {s.message && <p className="text-sm text-rose-100 sm:col-span-2">{s.message}</p>}
    </form>
  );
}
