import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Stripe via its REST API (no SDK dependency), in TEST MODE ONLY. It needs STRIPE_SECRET_KEY (a test
 * key) + STRIPE_PRICE_ID (+ STRIPE_WEBHOOK_SECRET for the webhook). A live key is refused here, and the
 * database setting has no 'live' value, so real charges need a deliberate code and database change.
 */
export const isTestKey = (k: string | undefined) => /^(sk|rk)_test_/.test(k?.trim() ?? "");

export function stripeConfigured(): boolean {
  return isTestKey(process.env.STRIPE_SECRET_KEY) && Boolean(process.env.STRIPE_PRICE_ID?.trim());
}

export interface Price {
  pence: number;
  currency: string;
}
export const priceLabel = (p: Price) => `${new Intl.NumberFormat("en-GB", { style: "currency", currency: p.currency, minimumFractionDigits: p.pence % 100 ? 2 : 0 }).format(p.pence / 100)} per month`;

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
  /** Canva and Adobe Express editing: included for every practice with access. */
  pro: boolean;
  trial_ends_at: string | null;
  /** Null whenever prices are hidden: always during a pilot, and for everyone until Arc's owner turns them on. */
  price: Price | null;
}

export async function workspaceFlags(practiceId: string): Promise<WorkspaceFlags> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("workspace_flags", { p_practice_id: practiceId });
  const f = data as Partial<WorkspaceFlags> | null;
  // If the check itself fails, nothing is unlocked and no price is shown.
  return { show_billing: f?.show_billing ?? false, access: f?.access ?? "read_only", billing_state: f?.billing_state ?? null, pro: f?.access === "full", trial_ends_at: f?.trial_ends_at ?? null, price: f?.price ?? null };
}

/** Studio Pro is offered at conversion only when its Stripe price exists. */
export function proAvailable(): boolean {
  return Boolean(process.env.STRIPE_PRO_PRICE_ID?.trim());
}
export const PRO_PRICE_LABEL = process.env.STUDIO_PRO_PRICE_LABEL?.trim() || null;

/** The Stripe price must match Arc's own setting, so nobody is shown one price and charged another. */
async function assertPriceMatches(priceId: string, price: Price) {
  const res = await fetch(`https://api.stripe.com/v1/prices/${encodeURIComponent(priceId)}`, { headers: { authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` } });
  const p = (await res.json().catch(() => ({}))) as { unit_amount?: number; currency?: string; livemode?: boolean; recurring?: { interval?: string; interval_count?: number } };
  if (!res.ok || p.livemode !== false || p.unit_amount !== price.pence || p.currency?.toUpperCase() !== price.currency || p.recurring?.interval !== "month" || p.recurring.interval_count !== 1) {
    throw new Error("The Stripe price doesn't match the price in Arc's settings.");
  }
}

export async function checkoutUrl(p: { price: Price; practiceId: string; email: string | null; returnBase: string; plan?: "studio" | "studio_pro" }): Promise<string> {
  if (!stripeConfigured()) throw new Error("Stripe test mode isn't set up.");
  const plan = p.plan === "studio_pro" && proAvailable() ? "studio_pro" : "studio";
  if (plan === "studio") await assertPriceMatches(process.env.STRIPE_PRICE_ID!, p.price);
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
