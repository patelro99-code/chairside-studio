"use server";

import { submitEnquiry, type SubmitResult } from "@/lib/enquiries";

export async function sendEnquiry(_prev: SubmitResult | null, form: FormData): Promise<SubmitResult> {
  const v = (k: string) => {
    const x = form.get(k);
    return typeof x === "string" ? x : null;
  };
  return submitEnquiry({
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
    company: v("company") ?? "",
  });
}
