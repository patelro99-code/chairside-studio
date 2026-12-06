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
      <div className="flex gap-2">
        <input name="email" type="email" required placeholder="colleague@practice.co.uk" className="flex-1 rounded-md border border-stone-300 px-3 py-2 text-sm" />
        <select name="role" defaultValue="clinician" className="rounded-md border border-stone-300 px-2 py-2 text-sm">
          <option value="clinician">Clinician</option>
          <option value="marketing">Marketing staff</option>
          <option value="owner">Practice owner</option>
        </select>
      </div>
      <button disabled={pending} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
        {pending ? "Inviting…" : "Send invitation"}
      </button>
      <ActionResult state={state} />
    </form>
  );
}
