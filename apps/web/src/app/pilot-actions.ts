"use server";

import { createAdminClient } from "@/lib/supabase/admin";

export type PilotState = { ok: boolean; message: string | null };

/** The database quietly drops requests past this many an hour, so we stop first and say so. */
const HOURLY_CAP = 200;

/** Public "request an invitation" (no pricing, no account created). */
export async function requestPilot(_prev: PilotState, formData: FormData): Promise<PilotState> {
  if (formData.get("q7x")) return { ok: true, message: "Thanks, we'll be in touch." }; // honeypot
  const f = (k: string) => String(formData.get(k) ?? "").slice(0, 1000);
  const db = createAdminClient();
  const { count } = await db.from("pilot_requests").select("id", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - 3_600_000).toISOString());
  if ((count ?? 0) >= HOURLY_CAP) {
    console.error("pilot requests: hourly limit reached, new requests are being turned away");
    return { ok: false, message: "Not sent. We have had a lot of requests. Please try again later." };
  }
  const { data, error } = await db.rpc("request_pilot_invite", { p_name: f("name"), p_practice: f("practice"), p_email: f("email"), p_role: f("role"), p_message: f("message") });
  if (error) return { ok: false, message: "Not sent. Please try again." };
  if (data !== true) return { ok: false, message: "Not sent. Please add your name, practice and a valid email." };
  return { ok: true, message: "Thank you. We'll be in touch about the invite-only clinical pilot." };
}
