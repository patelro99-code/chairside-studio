"use server";

import { submitEnquiry, type SubmitResult } from "@/lib/enquiries";

/** What the visitor typed, handed back on an error so the form doesn't empty itself when scripts are off. */
export type FormValues = { name: string; phone: string; email: string; treatment: string; window: string; existing: string; consent: boolean };
export type FormState = (SubmitResult & { values?: FormValues }) | null;

export async function sendEnquiry(_prev: FormState, form: FormData): Promise<FormState> {
  const v = (k: string) => {
    const x = form.get(k);
    return typeof x === "string" ? x : null;
  };
  const r = await submitEnquiry({
    form: v("form") ?? undefined,
    page: v("page") ?? "",
    via: v("via") || null,
    channel: v("c") === "qr" ? "qr" : v("c") === "link" ? "link" : null,
    name: v("name") ?? "",
    phone: v("phone") ?? "",
    email: v("email") ?? "",
    treatment: v("treatment") ?? "",
    window: v("window") ?? "any",
    existing: v("existing") ?? "no",
    consent: v("consent") ?? undefined,
    trap: v("q7x") ?? "",
  });
  if (r.ok) return r;
  return {
    ...r,
    values: { name: v("name") ?? "", phone: v("phone") ?? "", email: v("email") ?? "", treatment: v("treatment") ?? "", window: v("window") ?? "any", existing: v("existing") ?? "no", consent: v("consent") === "on" },
  };
}
