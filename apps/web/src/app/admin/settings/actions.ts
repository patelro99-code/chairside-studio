"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/auth";
import { plain } from "@/lib/signoff";
import { createClient } from "@/lib/supabase/server";
import type { ActionState } from "../practices/actions";

/** Arc's owner only. Every change runs as the signed-in person, so the database checks it and logs who made it. */
async function call(fn: string, args: Record<string, unknown>, done: string): Promise<ActionState> {
  await requireSuperAdmin();
  const { error } = await (await createClient()).rpc(fn, args);
  if (error) return { ok: false, message: plain(error.message) };
  revalidatePath("/admin/settings");
  return { ok: true, message: done };
}

const pounds = z.coerce.number().min(0).max(10000);
const count = z.coerce.number().int().min(0).max(100000);

export async function savePricing(_p: ActionState, form: FormData): Promise<ActionState> {
  const d = z.object({ price: pounds, trial_months: z.coerce.number().int().min(0).max(12), pilot_days: z.coerce.number().int().min(1).max(180), show_prices: z.enum(["on"]).optional() }).safeParse(Object.fromEntries(form));
  if (!d.success) return { ok: false, message: "Check the numbers." };
  return call("admin_set_billing_settings", { p: { price_pence: Math.round(d.data.price * 100), trial_months: d.data.trial_months, pilot_days: d.data.pilot_days, show_prices: d.data.show_prices === "on" } }, "Saved. The Stripe test price has to match before anyone can check out.");
}

export async function saveLimits(_p: ActionState, form: FormData): Promise<ActionState> {
  const allowances: Record<string, Record<string, number>> = {};
  const ceilings: Record<string, number> = {};
  const costs: Record<string, number> = {};
  for (const [k, v] of form) {
    const [group, a, b] = k.split(".");
    if (group === "allow") {
      const n = count.safeParse(v);
      if (!n.success) return { ok: false, message: "Allowances must be whole numbers." };
      (allowances[a] ??= {})[b] = n.data;
    } else if (group === "ceiling" || group === "cost") {
      const n = (group === "ceiling" ? pounds : z.coerce.number().min(0).max(10000)).safeParse(v);
      if (!n.success) return { ok: false, message: "Amounts must be zero or more." };
      if (group === "ceiling") ceilings[a] = Math.round(n.data * 100);
      else costs[a] = n.data;
    }
  }
  return call("admin_set_billing_settings", { p: { allowances, ai_ceiling_pence: ceilings, unit_costs: costs } }, "Saved.");
}

export async function saveDeclaration(_p: ActionState, form: FormData): Promise<ActionState> {
  const d = z.object({ label: z.string().trim().min(4).max(60), body: z.string().trim().min(40).max(2000), solicitor: z.enum(["on"]).optional() }).safeParse(Object.fromEntries(form));
  if (!d.success) return { ok: false, message: "The button needs 4 to 60 characters and the wording 40 to 2,000." };
  return call("admin_publish_declaration", { p_label: d.data.label, p_body: d.data.body, p_solicitor_approved: d.data.solicitor === "on" }, "Saved as a new version. Earlier signatures keep the wording they were signed with.");
}

export async function saveRedPolicy(_p: ActionState, form: FormData): Promise<ActionState> {
  const d = z.object({ region: z.enum(["global", "uk", "eu", "br", "us", "au"]), policy: z.enum(["block", "export"]) }).safeParse(Object.fromEntries(form));
  if (!d.success) return { ok: false, message: "Choose block or export. Publish is locked." };
  return call("admin_set_red_policy", { p_region: d.data.region, p_policy: d.data.policy }, "Saved.");
}
