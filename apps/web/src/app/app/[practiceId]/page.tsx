import Link from "next/link";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PracticeOverview({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { practice, role } = await requirePractice(practiceId);
  const supabase = await createClient();

  const [{ data: brand }, { count: teamCount }] = await Promise.all([
    supabase.from("practice_brand_profiles").select("approved_at, source, website_url").eq("practice_id", practiceId).single(),
    supabase.from("practice_members").select("user_id", { count: "exact", head: true }).eq("practice_id", practiceId),
  ]);

  const steps = [
    { done: Boolean(practice.contact_email && practice.nhs_status), label: "Confirm practice details", href: `/app/${practiceId}/onboarding` },
    { done: brand?.source !== "default", label: "Import your brand from your website or logo", href: `/app/${practiceId}/onboarding#brand` },
    { done: Boolean(brand?.approved_at), label: "Review and approve your Brand Kit", href: `/app/${practiceId}/brand` },
    { done: (teamCount ?? 0) > 1, label: "Invite your team", href: `/app/${practiceId}/team`, ownerOnly: true },
  ].filter((s) => !s.ownerOnly || role === "owner" || role === "super_admin");

  const remaining = steps.filter((s) => !s.done).length;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Welcome{practice.onboarding_completed_at ? " back" : ""}</h1>
        <p className="mt-1 text-stone-600">
          {remaining === 0
            ? "Your workspace is set up. Content creation tools arrive here next."
            : `${remaining} step${remaining === 1 ? "" : "s"} to finish setting up ${practice.name}.`}
        </p>
      </div>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={s.label}>
            <Link
              href={s.href}
              className={`flex items-center gap-3 rounded-lg border bg-white px-4 py-3 ${s.done ? "border-green-200" : "border-stone-200 hover:border-brand"}`}
            >
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${s.done ? "bg-green-600 text-white" : "bg-stone-200 text-stone-700"}`}
              >
                {s.done ? "✓" : i + 1}
              </span>
              <span className={s.done ? "text-stone-500 line-through" : ""}>{s.label}</span>
            </Link>
          </li>
        ))}
      </ol>
    </div>
  );
}
