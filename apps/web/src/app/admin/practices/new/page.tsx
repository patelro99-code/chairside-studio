"use client";

import Link from "next/link";
import { useActionState } from "react";
import { ActionResult } from "@/components/action-result";
import { createPracticeWithOwner, type ActionState } from "../actions";

export default function NewPracticePage() {
  const [state, action, pending] = useActionState<ActionState, FormData>(createPracticeWithOwner, { ok: false, message: null });

  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-semibold">New practice</h1>
      <p className="mt-1 text-sm text-stone-600">
        Practices join by invitation only. The owner sets their password from the link, then completes onboarding.
      </p>

      <form action={action} className="mt-6 space-y-4 rounded-lg border border-stone-200 bg-white p-5">
        <label className="block">
          <span className="text-sm font-medium">Practice name</span>
          <input name="name" required minLength={2} maxLength={200} className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2" />
        </label>
        <div className="grid grid-cols-2 gap-4">
          <label className="block">
            <span className="text-sm font-medium">Region</span>
            <select name="region" defaultValue="uk" className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2">
              <option value="uk">United Kingdom (live)</option>
              <option value="eu" disabled>Portugal / EU (Phase 3)</option>
              <option value="br" disabled>Brazil (Phase 3)</option>
              <option value="us" disabled>New York, US (Phase 3)</option>
              <option value="au" disabled>Australia (Phase 3)</option>
            </select>
          </label>
          <label className="block">
            <span className="text-sm font-medium">NHS status</span>
            <select name="nhsStatus" defaultValue="" className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2">
              <option value="">Not set</option>
              <option value="nhs">NHS</option>
              <option value="mixed">Mixed NHS / private</option>
              <option value="private">Private</option>
            </select>
          </label>
        </div>
        <label className="block">
          <span className="text-sm font-medium">Practice website (optional)</span>
          <input name="websiteUrl" placeholder="www.example-dental.co.uk" className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2" />
        </label>
        <label className="block">
          <span className="text-sm font-medium">Owner&apos;s email</span>
          <input name="ownerEmail" type="email" required className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2" />
        </label>
        <button disabled={pending} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
          {pending ? "Creating…" : "Create practice and invite owner"}
        </button>
        <ActionResult state={state} />
        {state.ok && state.practiceId && (
          <Link href={`/admin/practices/${state.practiceId}`} className="block text-sm text-brand underline">
            Open practice
          </Link>
        )}
      </form>
    </div>
  );
}
