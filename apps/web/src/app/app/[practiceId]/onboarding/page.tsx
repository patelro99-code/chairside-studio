import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { finishOnboarding } from "../brand/actions";
import { DetailsForm, ImportForm } from "./forms";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up your practice · Arc" };

export default async function OnboardingPage({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { practice, role } = await requirePractice(practiceId);
  const supabase = await createClient();
  const { data: brand } = await supabase
    .from("practice_brand_profiles")
    .select("website_url, social_handles, approved_at")
    .eq("practice_id", practiceId)
    .single();
  const isOwner = role === "owner" || role === "super_admin";
  const canBrand = isOwner || role === "marketing";

  return (
    <div className="max-w-2xl space-y-10">
      <div>
        <h1 className="text-2xl font-semibold">Set up {practice.name}</h1>
        <p className="mt-1 text-sm text-slate">Three short steps. You can change everything later.</p>
      </div>

      <section className="space-y-3">
        <h2 className="font-semibold">1. Practice details</h2>
        {isOwner ? (
          <DetailsForm
            practiceId={practiceId}
            defaults={{ name: practice.name, contact_email: practice.contact_email ?? "", nhs_status: practice.nhs_status ?? "" }}
          />
        ) : (
          <p className="text-sm text-slate">Your practice owner completes this step.</p>
        )}
      </section>

      <section id="brand" className="space-y-3">
        <h2 className="font-semibold">2. Import your brand</h2>
        <p className="text-sm text-slate">
          We read your website&apos;s colours, fonts, logo and writing style, and pick up your social profile links. Nothing is
          posted anywhere. You review everything before it&apos;s used.
        </p>
        {canBrand ? (
          <ImportForm
            practiceId={practiceId}
            defaults={{ website_url: brand?.website_url ?? "", handles: (brand?.social_handles as Record<string, string>) ?? {} }}
          />
        ) : (
          <p className="text-sm text-slate">Owners and marketing staff can import the brand.</p>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">3. Approve your Brand Kit</h2>
        <p className="text-sm text-slate">
          {brand?.approved_at ? "Approved. " : "After importing, review the result on the Brand kit page and approve it. "}
        </p>
        {isOwner && (
          <form action={finishOnboarding.bind(null, practiceId)}>
            <button
              disabled={!brand?.approved_at}
              className="rounded-md bg-brand px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              Finish setup
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
