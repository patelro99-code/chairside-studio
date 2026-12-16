import { cleanLabels } from "@chairside/content";
import { requirePractice } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";
import { LabelsForm } from "./form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Labels and region · Arc" };

export default async function LabelsPage({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { practice } = await requirePractice(practiceId);
  const db = createAdminClient();
  const [{ data: brand }, { data: p }] = await Promise.all([
    db.from("practice_brand_profiles").select("label_settings").eq("practice_id", practiceId).maybeSingle(),
    db.from("practices").select("region").eq("id", practiceId).single(),
  ]);
  return (
    <main className="mx-auto max-w-3xl px-5 pb-24 pt-8 sm:px-8">
      <h1 className="font-display text-[2.6rem] font-light leading-[1.05] sm:text-[3.2rem]">Labels and region</h1>
      <p className="mt-3 max-w-2xl text-lg text-slate">Choose which notes appear on your designs and videos. Arc adds only what you switch on.</p>
      <LabelsForm practiceId={practiceId} practiceName={practice.name} initial={cleanLabels(brand?.label_settings)} region={(p?.region as string) ?? "global"} />
    </main>
  );
}
