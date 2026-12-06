"use client";

import { useActionState } from "react";
import { importBrand, saveDetails, type BrandActionState } from "../brand/actions";

const initial: BrandActionState = { ok: false, message: null };

export function DetailsForm({
  practiceId,
  defaults,
}: {
  practiceId: string;
  defaults: { name: string; contact_email: string; nhs_status: string };
}) {
  const [state, action, pending] = useActionState(saveDetails.bind(null, practiceId), initial);
  return (
    <form action={action} className="space-y-4 rounded-lg border border-stone-200 bg-white p-5">
      <label className="block text-sm">
        <span className="font-medium">Practice name</span>
        <input name="name" defaultValue={defaults.name} required className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="font-medium">Contact email for patients</span>
          <input name="contact_email" type="email" defaultValue={defaults.contact_email} required className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2" />
        </label>
        <label className="block text-sm">
          <span className="font-medium">NHS status</span>
          <select name="nhs_status" defaultValue={defaults.nhs_status} required className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2">
            <option value="" disabled>
              Choose
            </option>
            <option value="nhs">NHS</option>
            <option value="mixed">Mixed NHS / private</option>
            <option value="private">Private</option>
          </select>
        </label>
      </div>
      <p className="text-xs text-stone-500">GDC guidance requires your NHS / private status on all practice publicity; we add it automatically.</p>
      <button disabled={pending} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
        {pending ? "Saving…" : "Save details"}
      </button>
      {state.message && <p className={`text-sm ${state.ok ? "text-green-700" : "text-red-700"}`}>{state.message}</p>}
    </form>
  );
}

export function ImportForm({
  practiceId,
  defaults,
}: {
  practiceId: string;
  defaults: { website_url: string; handles: Record<string, string> };
}) {
  const [state, action, pending] = useActionState(importBrand.bind(null, practiceId), initial);
  return (
    <form action={action} className="space-y-4 rounded-lg border border-stone-200 bg-white p-5">
      <label className="block text-sm">
        <span className="font-medium">Website</span>
        <input name="website_url" defaultValue={defaults.website_url} placeholder="www.your-practice.co.uk" className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        {(["instagram", "facebook", "tiktok", "linkedin"] as const).map((k) => (
          <label key={k} className="block text-sm">
            <span className="capitalize text-stone-600">{k}</span>
            <input
              name={k}
              defaultValue={defaults.handles[k] ?? ""}
              placeholder={k === "linkedin" ? "company/your-practice" : "@yourpractice"}
              className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2"
            />
          </label>
        ))}
      </div>
      <p className="text-xs text-stone-500">
        No website? Leave it blank: you&apos;ll get a starter palette, and you can upload your logo on the Brand kit page.
      </p>
      <button disabled={pending} className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
        {pending ? "Reading your website…" : "Import my brand"}
      </button>
      {state.message && <p className={`text-sm ${state.ok ? "text-green-700" : "text-red-700"}`}>{state.message}</p>}
    </form>
  );
}
