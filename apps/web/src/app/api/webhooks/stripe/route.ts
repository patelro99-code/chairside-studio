import { NextResponse } from "next/server";
import { planFromCheckout } from "@chairside/content";
import { stripeEventTarget, verifyStripeSignature } from "@chairside/content";
import { transition } from "@/lib/billing";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Stripe → billing state machine. Signature verified on the raw body,
 * idempotent on event id, and the only path to paid_active / past_due.
 */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new NextResponse("Stripe webhook not configured", { status: 503 });
  const raw = await req.text();
  if (!verifyStripeSignature(raw, req.headers.get("stripe-signature"), secret)) {
    return new NextResponse("Invalid signature", { status: 400 });
  }
  const event = JSON.parse(raw) as {
    id: string;
    type: string;
    livemode?: boolean;
    data: { object: Record<string, unknown> & { metadata?: Record<string, string>; subscription_details?: { metadata?: Record<string, string> } } };
  };
  // Test mode only: a real charge must never change an account until Arc's owner says so.
  if (event.livemode !== false) return new NextResponse("Live events aren't accepted", { status: 400 });
  const obj = event.data.object;
  const practiceId =
    obj.metadata?.practice_id ?? (obj.client_reference_id as string | undefined) ?? obj.subscription_details?.metadata?.practice_id ?? (obj.parent as { subscription_details?: { metadata?: Record<string, string> } } | undefined)?.subscription_details?.metadata?.practice_id;

  const db = createAdminClient();
  const { error: dup } = await db.schema("billing").from("stripe_events").insert({ id: event.id, type: event.type, practice_id: practiceId && /^[0-9a-f-]{36}$/.test(practiceId) ? practiceId : null });
  if (dup) return NextResponse.json({ received: true, duplicate: true });
  if (!practiceId || !/^[0-9a-f-]{36}$/.test(practiceId)) return NextResponse.json({ received: true, ignored: "no practice" });

  if (event.type === "checkout.session.completed") {
    const plan = planFromCheckout(obj.metadata as Record<string, string> | undefined, undefined, process.env);
    await db
      .schema("billing")
      .from("practice_billing")
      .update({
        stripe_customer_id: (obj.customer as string) ?? null,
        stripe_subscription_id: (obj.subscription as string) ?? null,
        stripe_price_id: plan === "studio_pro" ? (process.env.STRIPE_PRO_PRICE_ID ?? null) : (process.env.STRIPE_PRICE_ID ?? null),
        plan,
        plan_changed_at: new Date().toISOString(),
      })
      .eq("practice_id", practiceId);
  }
  if (event.type.startsWith("customer.subscription.") && typeof obj.current_period_end === "number") {
    await db.schema("billing").from("practice_billing").update({ current_period_end: new Date((obj.current_period_end as number) * 1000).toISOString() }).eq("practice_id", practiceId);
  }

  const target = stripeEventTarget(event.type, obj as { status?: string; payment_status?: string; mode?: string });
  if (target) {
    const { data: b } = await db.schema("billing").from("practice_billing").select("state").eq("practice_id", practiceId).single();
    if (b && b.state !== target) {
      try {
        await transition(practiceId, target, "stripe_webhook", { note: `${event.type} ${event.id}` });
      } catch (err) {
        // Not an allowed transition from the current state (e.g. invoice.paid during pilot): record and ignore.
        console.warn("billing transition skipped", event.type, (err as Error).message);
      }
    }
  }
  return NextResponse.json({ received: true });
}
