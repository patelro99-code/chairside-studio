"use server";

import { createClient } from "@supabase/supabase-js";

export type PilotState = { ok: boolean; message: string | null };

/** Public "request an invitation" (no pricing, no account created). */
export async function requestPilot(_prev: PilotState, formData: FormData): Promise<PilotState> {
  if (formData.get("website")) return { ok: true, message: "Thanks, we'll be in touch." }; // honeypot
  const f = (k: string) => String(formData.get(k) ?? "").slice(0, 1000);
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc("request_pilot_invite", { p_name: f("name"), p_practice: f("practice"), p_email: f("email"), p_role: f("role"), p_message: f("message") });
  if (error || data !== true) return { ok: false, message: "Please add your name, practice and a valid email." };
  return { ok: true, message: "Thank you. We'll be in touch about the invite-only clinical pilot." };
}
