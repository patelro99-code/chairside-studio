"use client";

import { useActionState } from "react";
import { signIn, type SignInState } from "./actions";

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<SignInState, FormData>(signIn, { error: null });
  return (
    <form action={action} className="mt-10 space-y-5">
      <input type="hidden" name="next" value={next} />
      <label className="block">
        <span className="text-[13px] font-medium text-ink">Email</span>
        <input name="email" type="email" autoComplete="email" required className="mt-2 h-12 w-full px-4 text-[15px]" />
      </label>
      <label className="block">
        <span className="text-[13px] font-medium text-ink">Password</span>
        <input name="password" type="password" autoComplete="current-password" required minLength={8} className="mt-2 h-12 w-full px-4 text-[15px]" />
      </label>
      {state.error && <p role="alert" className="rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad">{state.error}</p>}
      <button disabled={pending} className="h-12 w-full rounded-full bg-ink text-sm font-semibold text-surface transition hover:bg-ink/90 disabled:opacity-60">
        {pending ? "Signing in…" : "Enter your studio"}
      </button>
      <p className="border-t border-line pt-5 text-[13px] leading-relaxed text-slate">Forgotten your password? Ask the Arc team for a reset link. If you don&apos;t know how to reach them, ask your practice owner.</p>
    </form>
  );
}
