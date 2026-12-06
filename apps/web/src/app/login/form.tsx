"use client";

import { useActionState } from "react";
import { signIn, type SignInState } from "./actions";

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<SignInState, FormData>(signIn, { error: null });
  return (
    <form action={action} className="mt-8 space-y-4">
      <input type="hidden" name="next" value={next} />
      <label className="block">
        <span className="text-sm font-medium text-stone-700">Email</span>
        <input name="email" type="email" autoComplete="email" required className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 outline-none ring-teal-500/30 focus:border-teal-600 focus:ring-4" />
      </label>
      <label className="block">
        <span className="text-sm font-medium text-stone-700">Password</span>
        <input name="password" type="password" autoComplete="current-password" required minLength={8} className="mt-1 w-full rounded-xl border border-stone-300 bg-white px-4 py-3 outline-none ring-teal-500/30 focus:border-teal-600 focus:ring-4" />
      </label>
      {state.error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{state.error}</p>}
      <button disabled={pending} className="w-full rounded-xl bg-gradient-to-r from-teal-600 to-cyan-600 px-4 py-3 font-semibold text-white shadow-lg shadow-teal-600/20 transition hover:brightness-110 disabled:opacity-60">
        {pending ? "Signing in…" : "Sign in"}
      </button>
      <p className="text-center text-xs text-stone-500">Forgotten your password? Ask your practice owner or the Chairside team for a reset link.</p>
    </form>
  );
}
