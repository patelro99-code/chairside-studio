"use client";

import { useActionState } from "react";
import { ActionResult } from "@/components/action-result";
import { inviteMember, type TeamActionState } from "./actions";

export function InviteForm({ practiceId }: { practiceId: string }) {
  const [state, action, pending] = useActionState<TeamActionState, FormData>(inviteMember.bind(null, practiceId), {
    ok: false,
    message: null,
  });
  return (
    <form action={action} className="max-w-lg space-y-3 rounded-lg border border-stone-200 bg-white p-5">
      <h2 className="font-semibold">Invite someone</h2>
      <div className="flex flex-wrap gap-2">
        <label className="flex-1 text-xs text-slate">
          Their email
          <input name="email" type="email" required placeholder="colleague@practice.co.uk" className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2 text-sm" />
        </label>
        <label className="text-xs text-slate">
          Their role
        <select name="role" required defaultValue="" aria-describedby="role-help" className="mt-1 block rounded-md border border-stone-300 px-2 py-2 text-sm">
          <option value="" disabled>Choose a role</option>
          <option value="clinician">Clinician</option>
          <option value="marketing">Marketing staff</option>
          <option value="owner">Practice owner</option>
        </select>
        </label>
      </div>
      <ul id="role-help" className="space-y-1 text-xs text-slate">
        <li>Clinician: can make and approve posts, including ones that make a clinical claim or show a patient case.</li>
        <li>Marketing staff: can make posts, and approve ones with no clinical claim, patient case, offer or notice.</li>
        <li>Practice owner: can do all of this, manage the team and billing, and sign legal notices.</li>
      </ul>
      <button disabled={pending} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
        {pending ? "Inviting…" : "Send invitation"}
      </button>
      <ActionResult state={state} />
    </form>
  );
}
