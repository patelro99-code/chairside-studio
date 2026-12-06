"use client";

import { useActionState } from "react";
import { addVaultPatient, shredPatient, turnOnVault, type VaultState } from "./actions";

const initial: VaultState = { ok: false, message: null };
const Msg = ({ s }: { s: VaultState }) => (s.message ? <p className={`text-sm ${s.ok ? "text-green-700" : "text-red-700"}`}>{s.message}</p> : null);

export function EnableForm({ practiceId }: { practiceId: string }) {
  const [s, action, pending] = useActionState(turnOnVault.bind(null, practiceId), initial);
  return (
    <form action={action} className="space-y-3 rounded-lg border border-stone-200 bg-white p-5 text-sm">
      <label className="flex gap-2">
        <input type="checkbox" name="ack" />
        <span>
          I understand identifiable photos need the patient&apos;s written consent for marketing use, and that shredding can&apos;t be
          undone.
        </span>
      </label>
      <button disabled={pending} className="rounded-md bg-brand px-4 py-2 text-white disabled:opacity-60">
        Switch on the Clinical Vault
      </button>
      <Msg s={s} />
    </form>
  );
}

export function AddPatientForm({ practiceId }: { practiceId: string }) {
  const [s, action, pending] = useActionState(addVaultPatient.bind(null, practiceId), initial);
  return (
    <form action={action} className="space-y-3 rounded-lg border border-stone-200 bg-white p-5 text-sm">
      <h2 className="font-semibold">Add a vault patient</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <input name="record" required maxLength={64} placeholder="Practice record number (hashed)" className="rounded-md border border-stone-300 px-3 py-2" autoComplete="off" />
        <input name="label" required maxLength={40} placeholder="Short label, e.g. Smile makeover A" className="rounded-md border border-stone-300 px-3 py-2" autoComplete="off" />
      </div>
      <input name="consent" maxLength={500} placeholder="Consent note (e.g. signed marketing consent form scanned to records, 3 Dec)" className="w-full rounded-md border border-stone-300 px-3 py-2" />
      <button disabled={pending} className="rounded-md border border-stone-300 px-4 py-2 disabled:opacity-60">
        Add patient
      </button>
      <Msg s={s} />
    </form>
  );
}

export function ShredForm({ practiceId, patientId }: { practiceId: string; patientId: string }) {
  const [s, action, pending] = useActionState(shredPatient.bind(null, practiceId, patientId), initial);
  return (
    <form action={action} className="flex items-center gap-2">
      <input name="confirm" placeholder="Type SHRED" className="w-24 rounded border border-red-300 px-2 py-1 text-xs" autoComplete="off" />
      <button disabled={pending} className="rounded border border-red-300 px-2 py-1 text-xs text-red-800">
        Shred
      </button>
      <Msg s={s} />
    </form>
  );
}
