import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Stripe via its REST API (no SDK dependency). Live with STRIPE_SECRET_KEY +
 * STRIPE_PRICE_ID (+ STRIPE_WEBHOOK_SECRET for the webhook). In sandbox the
 * practice sees a clearly labelled "simulated checkout"; nothing is charged.
 */
export function stripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim() && process.env.STRIPE_PRICE_ID?.trim());
}

export const PRICE_LABEL = "£100 per month";

async function stripe<T>(path: string, form: Record<string, string>): Promise<T> {
  const res = await fetch(`https://api.stripe.com/v1${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await res.json()) as T & { error?: { message: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `Stripe ${res.status}`);
  return body;
}

export interface WorkspaceFlags {
  show_billing: boolean;
  access: "full" | "paywall" | "read_only";
  billing_state: string | null;
  /** Studio Pro entitlement (external editors). Never a price. */
  pro: boolean;
}

export async function workspaceFlags(practiceId: string): Promise<WorkspaceFlags> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("workspace_flags", { p_practice_id: practiceId });
  // Arc is free to use: every practice gets full access and every feature, whatever its billing record says.
  return { ...((data as Partial<WorkspaceFlags>) ?? {}), show_billing: false, access: "full", billing_state: (data as Partial<WorkspaceFlags> | null)?.billing_state ?? null, pro: true };
}

/** Studio Pro is offered at conversion only when its Stripe price exists. */
export function proAvailable(): boolean {
  return Boolean(process.env.STRIPE_PRO_PRICE_ID?.trim());
}
export const PRO_PRICE_LABEL = process.env.STUDIO_PRO_PRICE_LABEL?.trim() || null;

export async function checkoutUrl(p: { practiceId: string; email: string | null; returnBase: string; plan?: "studio" | "studio_pro" }): Promise<string> {
  const plan = p.plan === "studio_pro" && proAvailable() ? "studio_pro" : "studio";
  const db = createAdminClient();
  const { data: b } = await db.schema("billing").from("practice_billing").select("stripe_customer_id").eq("practice_id", p.practiceId).single();
  const form: Record<string, string> = {
    mode: "subscription",
    "line_items[0][price]": plan === "studio_pro" ? process.env.STRIPE_PRO_PRICE_ID! : process.env.STRIPE_PRICE_ID!,
    "line_items[0][quantity]": "1",
    success_url: `${p.returnBase}/billing?status=success`,
    cancel_url: `${p.returnBase}/billing?status=cancelled`,
    client_reference_id: p.practiceId,
    "metadata[practice_id]": p.practiceId,
    "subscription_data[metadata][practice_id]": p.practiceId,
    "metadata[plan]": plan,
    "subscription_data[metadata][plan]": plan,
    "automatic_tax[enabled]": process.env.STRIPE_AUTOMATIC_TAX === "1" ? "true" : "false",
    billing_address_collection: "required",
    allow_promotion_codes: "true",
  };
  if (b?.stripe_customer_id) form.customer = b.stripe_customer_id;
  else if (p.email) form.customer_email = p.email;
  const s = await stripe<{ url: string }>("/checkout/sessions", form);
  return s.url;
}

export async function portalUrl(practiceId: string, returnUrl: string): Promise<string | null> {
  const { data: b } = await createAdminClient().schema("billing").from("practice_billing").select("stripe_customer_id").eq("practice_id", practiceId).single();
  if (!b?.stripe_customer_id) return null;
  const s = await stripe<{ url: string }>("/billing_portal/sessions", { customer: b.stripe_customer_id, return_url: returnUrl });
  return s.url;
}

export async function transition(practiceId: string, to: string, actor: "founder" | "stripe_webhook" | "practice", opts: { user?: string | null; note?: string; force?: boolean; extendDays?: number } = {}) {
  const { error } = await createAdminClient()
    .schema("billing")
    .rpc("transition", {
      p_practice_id: practiceId,
      p_to: to,
      p_actor: actor,
      p_actor_user: opts.user ?? null,
      p_note: opts.note ?? null,
      p_force: opts.force ?? false,
      p_extend_days: opts.extendDays ?? null,
    });
  if (error) throw new Error(error.message);
}
