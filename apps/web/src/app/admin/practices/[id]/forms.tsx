"use client";

import { useActionState } from "react";
import { ActionResult } from "@/components/action-result";
import { adminInvite, adminPasswordReset, type ActionState } from "../actions";

const initial: ActionState = { ok: false, message: null };

export function AdminInviteForm({ practiceId }: { practiceId: string }) {
  const [state, action, pending] = useActionState(adminInvite, initial);
  return (
    <form action={action} className="space-y-3 rounded-lg border border-stone-200 bg-white p-4">
      <h3 className="font-medium">Invite or re-send a link</h3>
      <input type="hidden" name="practiceId" value={practiceId} />
      <input name="email" type="email" required placeholder="email" className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm" />
      <select name="role" defaultValue="owner" className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm">
        <option value="owner">Practice owner</option>
        <option value="clinician">Clinician</option>
        <option value="marketing">Marketing staff</option>
      </select>
      <button disabled={pending} className="rounded-md bg-brand px-3 py-2 text-sm text-white disabled:opacity-60">
        {pending ? "Working…" : "Invite"}
      </button>
      <ActionResult state={state} />
    </form>
  );
}

export function AdminResetForm() {
  const [state, action, pending] = useActionState(adminPasswordReset, initial);
  return (
    <form action={action} className="space-y-3 rounded-lg border border-stone-200 bg-white p-4">
      <h3 className="font-medium">Password reset link</h3>
      <input name="email" type="email" required placeholder="member's email" className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm" />
      <button disabled={pending} className="rounded-md border border-stone-300 px-3 py-2 text-sm disabled:opacity-60">
        {pending ? "Working…" : "Create reset link"}
      </button>
      <ActionResult state={state} />
    </form>
  );
}
