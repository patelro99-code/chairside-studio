import { notFound, redirect } from "next/navigation";
import { appUrl } from "@/lib/app-url";
import { getSessionUser } from "@/lib/auth";
import { checkoutUrl, portalUrl, priceLabel, PRO_PRICE_LABEL, proAvailable, stripeConfigured, transition, workspaceFlags } from "@/lib/billing";
import { createAdminClient } from "@/lib/supabase/admin";
import { requirePractice, requirePracticeRole } from "@/lib/practice";

export const dynamic = "force-dynamic";
export const metadata = { title: "Billing · Arc" };

async function startCheckout(practiceId: string, plan: "studio" | "studio_pro") {
  "use server";
  await requirePracticeRole(practiceId, ["owner"], { allowLocked: true });
  const user = await getSessionUser();
  const flags = await workspaceFlags(practiceId);
  if (flags.billing_state !== "conversion_required") redirect(`/app/${practiceId}`);
  if (!flags.price) redirect(`/app/${practiceId}/billing`); // nobody subscribes before they've been shown a price
  if (!stripeConfigured()) {
    // Arc's owner only: stand in for a completed Checkout, so the flow can be tested without Stripe.
    if (!user?.isSuperAdmin) redirect(`/app/${practiceId}/billing`);
    await transition(practiceId, "paid_active", "stripe_webhook", { note: `SANDBOX simulated checkout (${plan}, no charge)` });
    await createAdminClient().schema("billing").from("practice_billing").update({ plan, plan_changed_at: new Date().toISOString() }).eq("practice_id", practiceId);
    redirect(`/app/${practiceId}/billing?status=success`);
  }
  redirect(await checkoutUrl({ practiceId, email: user?.email ?? null, returnBase: `${appUrl()}/app/${practiceId}`, plan, price: flags.price }));
}

async function openPortal(practiceId: string) {
  "use server";
  await requirePracticeRole(practiceId, ["owner"], { allowLocked: true });
  const url = stripeConfigured() ? await portalUrl(practiceId, `${appUrl()}/app/${practiceId}/billing`) : null;
  redirect(url ?? `/app/${practiceId}/billing`);
}

async function decline(practiceId: string) {
  "use server";
  const { userId } = await requirePracticeRole(practiceId, ["owner"], { allowLocked: true });
  await transition(practiceId, "cancelled", "practice", { user: userId, note: "Declined at conversion" });
  redirect(`/app/${practiceId}`);
}

export default async function BillingPage({ params, searchParams }: { params: Promise<{ practiceId: string }>; searchParams: Promise<{ status?: string }> }) {
  const { practiceId } = await params;
  const { status } = await searchParams;
  const { practice, role } = await requirePractice(practiceId);
  const flags = await workspaceFlags(practiceId);
  // Pricing stays invisible during the pilot.
  if (!flags.show_billing) notFound();
  const price = flags.price;
  const canSimulate = !stripeConfigured() && Boolean((await getSessionUser())?.isSuperAdmin);
  const isOwner = role === "owner" || role === "super_admin";

  return (
    <div className="mx-auto max-w-xl space-y-6 py-6">
      {flags.billing_state === "conversion_required" ? (
        <>
          <h1 className="text-2xl font-semibold">Continue with Arc</h1>
          <p className="text-ink/80">
            Your free period for {practice.name} has finished.{" "}
            {price ? (
              <>
                To keep creating content, scheduling posts and tracking your QR codes, subscribe for <strong>{priceLabel(price)}</strong> (plus VAT where applicable). Cancel any time.
              </>
            ) : (
              "We'll be in touch about continuing. Everything you've made is safe, and nothing has been charged."
            )}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink/80">
            <li>Drafts in your brand, within a monthly fair-use limit</li>
            <li>Posts, carousels, stories, Reels, waiting-room TV, leaflets and newsletters</li>
            <li>Compliance checks, short links, QR codes and analytics</li>
            <li>Your content, photos and Brand Kit stay exactly as they are</li>
          </ul>
          {isOwner && !price ? null : isOwner ? (
            <div className="flex flex-wrap items-center gap-4">
              {stripeConfigured() || canSimulate ? (
                <form action={startCheckout.bind(null, practiceId, "studio")}>
                  <button className="rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white">{stripeConfigured() ? "Subscribe with Stripe (test mode, no charge)" : "Simulate subscription (Arc's owner only, no charge)"}</button>
                </form>
              ) : (
                <p className="text-sm text-slate">Subscriptions aren&apos;t open yet. We&apos;ll email you when they are.</p>
              )}
              {stripeConfigured() && proAvailable() && PRO_PRICE_LABEL && (
                <form action={startCheckout.bind(null, practiceId, "studio_pro")}>
                  <button className="rounded-full px-5 py-2.5 text-sm font-medium ring-1 ring-line">Studio Pro · {PRO_PRICE_LABEL} · adds Canva &amp; Adobe Express editing</button>
                </form>
              )}
              <form action={decline.bind(null, practiceId)}>
                <button className="text-sm text-slate/80 underline">No thanks, close our account</button>
              </form>
            </div>
          ) : (
            <p className="text-sm text-slate">Your practice owner can subscribe.</p>
          )}
          {status === "cancelled" && <p className="text-sm text-slate">Checkout was cancelled. Nothing has been charged.</p>}
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold">Billing</h1>
          <p className="text-ink/80">
            {flags.billing_state === "paid_active" ? price ? `Subscribed · ${priceLabel(price)}.` : "Subscribed." : "Your last payment didn't go through. Please update your card to avoid interruption."}
          </p>
          {status === "success" && <p className="rounded-md bg-green-50 p-3 text-sm text-green-900">Thank you, your subscription is active.</p>}
          {isOwner && stripeConfigured() && (
            <form action={openPortal.bind(null, practiceId)}>
              <button className="rounded-md border border-stone-300 px-4 py-2 text-sm">Manage card, invoices and plan</button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
