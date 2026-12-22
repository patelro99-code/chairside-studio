import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth";
import { ROLE_LABEL, type PracticeRole } from "@/lib/practice";
import { aiAllowanceFor } from "@/lib/ai-spend";
import { createAdminClient } from "@/lib/supabase/admin";
import { practiceValue } from "@/lib/value";
import { BillingControls } from "./billing-panel";
import { PipelineControls, type Quota } from "./pipeline-panel";
import { AdminInviteForm, AdminResetForm } from "./forms";

export const dynamic = "force-dynamic";

export default async function AdminPracticePage({ params }: { params: Promise<{ id: string }> }) {
  await requireSuperAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = createAdminClient();

  const [{ data: practice }, { data: members }, { data: invitations }, { data: brand }] = await Promise.all([
    db.from("practices").select("id, name, region, nhs_status, onboarding_completed_at, created_at").eq("id", id).maybeSingle(),
    db.from("practice_members").select("user_id, role, created_at").eq("practice_id", id),
    db.from("practice_invitations").select("id, email, role, delivery, created_at, accepted_at, revoked_at").eq("practice_id", id).order("created_at", { ascending: false }),
    db.from("practice_brand_profiles").select("source, approved_at, website_url, version").eq("practice_id", id).maybeSingle(),
  ]);
  if (!practice) notFound();
  const value = await practiceValue(id);
  const v = value.summary;
  const b = value.billing;
  const admin = createAdminClient();
  const [{ data: quota }, { count: consentWaiting }, { count: readyWaiting }] = await Promise.all([
    admin.rpc("case_quota", { p_practice_id: id }),
    admin.from("clinical_cases").select("id", { count: "exact", head: true }).eq("practice_id", id).eq("status", "needs_consent"),
    admin.from("clinical_cases").select("id", { count: "exact", head: true }).eq("practice_id", id).eq("status", "ready"),
  ]);

  const [{ data: bill }, ai] = await Promise.all([admin.schema("billing").from("practice_billing").select("state, plan, trial_ends_at, pilot_ends_at, ai_ceiling_pence").eq("practice_id", id).maybeSingle(), aiAllowanceFor(id)]);

  const userIds = (members ?? []).map((m) => m.user_id);
  const emails = new Map<string, string>();
  for (const uid of userIds) {
    const { data } = await db.auth.admin.getUserById(uid);
    if (data.user?.email) emails.set(uid, data.user.email);
  }

  return (
    <div className="space-y-8">
      <div>
        <Link href="/admin" className="text-sm text-slate/80 hover:text-gold-deep">
          ← Practices
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{practice.name}</h1>
        <p className="mt-1 text-sm text-slate">
          {practice.region.toUpperCase()} · {practice.nhs_status ?? "NHS status not set"} ·{" "}
          {practice.onboarding_completed_at ? "onboarding complete" : "onboarding in progress"} · brand kit{" "}
          {brand?.approved_at ? `approved (v${brand.version})` : brand?.source === "extracted" ? "extracted, awaiting approval" : "not set up"}
        </p>
        <Link href={`/app/${practice.id}`} className="mt-2 inline-block text-sm text-gold-deep underline">
          Open practice workspace
        </Link>
      </div>

      {quota && <PipelineControls practiceId={id} quota={quota as Quota} waiting={{ consent: consentWaiting ?? 0, capped: (quota as Quota).remaining > 0 && !(quota as Quota).paused ? 0 : (readyWaiting ?? 0) }} />}

      <section className="rounded-xl border border-line bg-enamel p-5">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div>
            <h2 className="font-semibold">Value summary</h2>
            <p className="text-sm text-slate">
              Day {v.daysInPilot} · {b?.state?.replace(/_/g, " ")}
              {v.healthy ? " · healthy adoption" : " · low adoption"}
            </p>
          </div>
          {b && <BillingControls
              practiceId={practice.id}
              today={new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date())}
              pro={bill?.plan === "studio_pro"}
              facts={{ state: bill?.state ?? b.state, trialEndsAt: bill?.trial_ends_at ?? null, pilotEndsAt: bill?.pilot_ends_at ?? null, ceiling: bill?.ai_ceiling_pence ?? null, defaultCeiling: ai.ceiling_pence, spent: ai.spent_pence, region: practice.region }}
            />}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-4 text-sm md:grid-cols-4">
          {[
            ["Approved assets", v.approvedAssets],
            ["Drafts created", v.adoption.drafts],
            ["Hours saved (estimate)", v.hoursSavedEstimate],
            ["Break-even rate", v.breakEvenHourlyRate ? `£${v.breakEvenHourlyRate}/h` : "–"],
            ["Photos processed", v.adoption.photos],
            ["Metadata stripped", v.adoption.metadataStripped],
            ["Photos confirmed anonymised", value.photosConfirmed],
            ["Active users (30d)", v.adoption.activeUsers],
            ["QR scans", v.engagement.qrScans],
            ["Link clicks", v.engagement.clicks],
            ["Unique visitors", v.engagement.uniqueVisitors],
            ["Posts published", `${v.engagement.postsPublished}${value.simulatedPosts ? ` (+${value.simulatedPosts} simulated)` : ""}`],
          ].map(([k, val]) => (
            <div key={k as string}>
              <dt className="text-xs uppercase tracking-wide text-slate/80">{k}</dt>
              <dd className="text-lg font-semibold tabular-nums">{val}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-slate/80">
          Hours saved assumes typical hands-on minutes per approved asset:{" "}
          {Object.entries(value.assumptions).map(([f, m]) => `${f.replace("_", " ")} ${m}`).join(", ")}. Practices never see this panel.
        </p>
      </section>

      <section>
        <h2 className="font-semibold">Team</h2>
        <table className="mt-2 w-full rounded-xl border border-line bg-enamel text-sm">
          <tbody>
            {(members ?? []).map((m) => (
              <tr key={m.user_id} className="border-t border-line">
                <td className="px-4 py-2">{emails.get(m.user_id) ?? m.user_id}</td>
                <td className="px-4 py-2">{ROLE_LABEL[m.role as PracticeRole]}</td>
                <td className="px-4 py-2 text-slate/80">since {new Date(m.created_at).toLocaleDateString("en-GB")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h2 className="font-semibold">Invitations</h2>
        <table className="mt-2 w-full rounded-xl border border-line bg-enamel text-sm">
          <tbody>
            {(invitations ?? []).map((i) => (
              <tr key={i.id} className="border-t border-line">
                <td className="px-4 py-2">{i.email}</td>
                <td className="px-4 py-2">{ROLE_LABEL[i.role as PracticeRole]}</td>
                <td className="px-4 py-2">
                  {i.accepted_at ? "accepted" : i.revoked_at ? "replaced / revoked" : `pending (${i.delivery === "email" ? "emailed" : "link shared"})`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <AdminInviteForm practiceId={practice.id} />
        <AdminResetForm />
      </div>
    </div>
  );
}
