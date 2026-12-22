import { requireSuperAdmin } from "@/lib/auth";
import { isTestKey } from "@/lib/billing";
import { createAdminClient } from "@/lib/supabase/admin";
import { DeclarationForm, LimitsForm, PricingForm, RedPolicyRow } from "./forms";

export const dynamic = "force-dynamic";
export const metadata = { title: "Prices and notices · Arc" };

const COUNTRIES: Array<[string, string]> = [["uk", "United Kingdom"], ["eu", "Portugal"], ["br", "Brazil"], ["us", "United States (New York rules)"], ["au", "Australia"], ["global", "Country not set"]];
const card = "rounded-xl border border-line bg-enamel p-6";

export default async function AdminSettings() {
  await requireSuperAdmin();
  const db = createAdminClient();
  const [{ data: b }, { data: d }, { data: r }] = await Promise.all([
    db.schema("billing").from("settings").select("*").single(),
    db.from("notice_declarations").select("id, button_label, body, legal_status").order("id", { ascending: false }).limit(1).single(),
    db.from("notice_region_policy").select("region, red_policy"),
  ]);
  const red = new Map((r ?? []).map((x) => [x.region as string, x.red_policy as string]));
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Prices and notices</h1>
        <p className="mt-1 text-sm text-slate">Only you can see or change this page.</p>
      </div>
      <section className={card}>
        <h2 className="font-semibold">Subscription</h2>
        <p className="mb-4 mt-1 text-sm text-slate">
          Stripe is locked to test mode, so no real card can be charged. {key ? (isTestKey(key) ? "A Stripe test key is in place." : "The Stripe key set in Vercel is a live key, so Arc is ignoring it.") : "No Stripe key is set yet."}
        </p>
        <PricingForm price={b!.price_pence} trialMonths={b!.trial_months} pilotDays={b!.pilot_days} showPrices={b!.show_prices} />
      </section>
      <section className={card}>
        <h2 className="mb-4 font-semibold">Allowances and AI cost ceiling</h2>
        <LimitsForm allowances={b!.allowances} ceilings={b!.ai_ceiling_pence} costs={b!.unit_costs} />
      </section>
      <section className={card}>
        <h2 className="mb-4 font-semibold">What people sign</h2>
        <DeclarationForm key={d!.id} version={d!.id} label={d!.button_label} body={d!.body} draft={d!.legal_status !== "solicitor_approved"} />
      </section>
      <section className={card}>
        <h2 className="font-semibold">Red items, by country</h2>
        <p className="mb-3 mt-1 text-sm text-slate">Arc never posts a red item or buys ads for it. Practices can choose to be stricter than this, never looser.</p>
        {COUNTRIES.map(([k, l]) => <RedPolicyRow key={k} region={k} label={l} policy={red.get(k) ?? "block"} />)}
      </section>
    </div>
  );
}
