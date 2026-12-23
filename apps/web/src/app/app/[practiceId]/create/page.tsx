import Link from "next/link";
import { enabledRegions, type Region } from "@chairside/content";
import { llmConfigured } from "@/lib/content/llm";
import { requirePracticeRole } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { CreateForm } from "./create-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create content · Arc" };

export default async function CreatePage({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { practice } = await requirePracticeRole(practiceId, ["owner", "clinician", "marketing"]);
  const supabase = await createClient();
  const [{ data: media }, { data: clinicians }, { data: brand }] = await Promise.all([
    supabase
      .from("media_assets")
      .select("id, title, kind, bucket, anonymisation_status")
      .eq("practice_id", practiceId)
      .eq("status", "ready")
      .or("anonymisation_status.eq.confirmed,bucket.eq.clinical-vault")
      .order("created_at", { ascending: false })
      .limit(60),
    supabase.from("practice_clinicians").select("id, display_name, registration_number").eq("practice_id", practiceId).eq("active", true),
    supabase.from("practice_brand_profiles").select("approved_at").eq("practice_id", practiceId).single(),
  ]);
  const regionOn = enabledRegions(process.env.REGION_MODULES).includes(practice.region as Region);

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Create content</h1>
        <p className="mt-1 text-sm text-slate">
          Say what you&apos;d like. Arc writes a draft in your brand and checks it against {practice.region === "uk" ? "GDC and ASA" : "regional"} rules.
          {llmConfigured() ? "" : " The AI writer isn't connected yet, so drafts come from Arc's built-in library."}
        </p>
      </div>
      {!brand?.approved_at && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          Your Brand Kit isn&apos;t approved yet; drafts will use the current settings.{" "}
          <Link href={`/app/${practiceId}/brand`} className="underline">
            Review it
          </Link>
        </p>
      )}
      {(clinicians ?? []).length === 0 && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          Add at least one clinician with their GDC number so it can appear on your content.{" "}
          <Link href={`/app/${practiceId}/clinicians`} className="underline">
            Clinician register
          </Link>
        </p>
      )}
      {regionOn ? (
        <CreateForm practiceId={practiceId} media={media ?? []} clinicians={clinicians ?? []} defaultPaper={practice.paper_size === "LETTER" ? "LETTER" : "A4"} />
      ) : (
        <p className="text-sm text-slate">Content generation for your region isn&apos;t switched on yet.</p>
      )}
    </div>
  );
}
