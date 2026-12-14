import Link from "next/link";
import { CONTACT_WINDOWS, growthStrip, TREATMENTS, type ContactWindow, type EnquiryStage, type Treatment, type WeekRow } from "@chairside/content";
import { Badge } from "@/components/ui";
import { landingUrl, openContact } from "@/lib/enquiries";
import { requirePractice } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { Checkin, type CheckinRow } from "./checkin";
import { NewPage } from "./new-page";
import { PhoneForm, ValuesForm } from "./settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Enquiries · Arc" };

const FORMAT_LABEL: Record<string, string> = {
  tv_video: "waiting-room TV",
  leaflet: "flyer",
  newsletter: "newsletter",
  follow_up_email: "email",
  gbp_post: "Google Business Profile",
  social_post: "social post",
  carousel: "carousel",
  story: "story",
  reel: "Reel",
  landing_page: "treatment page",
};

function source(channel: string, format: string | null): string {
  if (channel === "direct") return "Visited the page directly";
  if (format === "landing_page") return channel === "qr" ? "Scanned the practice's QR code for this page" : "Followed the practice's link to this page";
  const where = format ? FORMAT_LABEL[format] ?? format : "a campaign";
  return channel === "qr" ? `Scanned the QR on a ${where}` : `Followed the link in a ${where}`;
}

const pounds = (pence: number) => `£${Math.round(pence / 100).toLocaleString("en-GB")}`;

export default async function EnquiriesPage({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { role, practice } = await requirePractice(practiceId);
  const supabase = await createClient();
  const admin = createAdminClient();
  const isOwner = role === "owner";
  const [{ data: weeks }, { data: open }, { data: pages }, { data: facts }, { data: values }] = await Promise.all([
    supabase.from("value_summaries").select("*").eq("practice_id", practiceId).order("week_start", { ascending: false }).limit(12),
    supabase
      .from("enquiries")
      .select("id, created_at, stage, treatment_interest, channel, format, preferred_contact_window, existing_patient")
      .eq("practice_id", practiceId)
      .is("erased_at", null)
      .not("stage", "in", "(treatment_started,not_proceeding)")
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.from("landing_pages").select("id, slug, treatment, status, approved_at, created_at").eq("practice_id", practiceId).neq("status", "archived").order("created_at", { ascending: false }),
    admin.from("practices").select("public_phone, nhs_status").eq("id", practiceId).single(),
    isOwner ? supabase.from("treatment_values").select("treatment, typical_value_pence").eq("practice_id", practiceId) : Promise.resolve({ data: [] as Array<{ treatment: string; typical_value_pence: number }> }),
  ]);

  // Contact details are opened on the server, only for the open enquiries on screen.
  const ids = (open ?? []).map((e) => e.id as string);
  const { data: sealed } = ids.length ? await admin.from("enquiry_contacts").select("enquiry_id, sealed").in("enquiry_id", ids) : { data: [] };
  const contacts = new Map((sealed ?? []).map((s) => [s.enquiry_id as string, openContact(practiceId, s.enquiry_id as string, s.sealed as string)]));
  const rows: CheckinRow[] = (open ?? []).map((e) => {
    const c = contacts.get(e.id as string) ?? null;
    return {
      id: e.id as string,
      when: new Date(e.created_at as string).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }),
      stage: e.stage as EnquiryStage,
      treatment: TREATMENTS[e.treatment_interest as Treatment] ?? "General",
      source: source(e.channel as string, e.format as string | null),
      window: CONTACT_WINDOWS[e.preferred_contact_window as ContactWindow]?.toLowerCase() ?? "any time",
      existing: Boolean(e.existing_patient),
      name: c?.name ?? null,
      phone: c?.phone ?? null,
      email: c?.email ?? null,
    };
  });

  const strip = growthStrip((weeks ?? []) as WeekRow[]);
  const setupGaps = [!facts?.public_phone && "the practice phone number", !facts?.nhs_status && "whether the practice is NHS, private or both"].filter(Boolean) as string[];
  const valueMap = Object.fromEntries((values ?? []).map((v) => [v.treatment, v.typical_value_pence])) as Partial<Record<Treatment, number>>;

  return (
    <main className="mx-auto max-w-6xl px-5 pb-24 pt-8 sm:px-8">
      <h1 className="font-display text-[2.6rem] font-light leading-[1.05] sm:text-[3.2rem]">Enquiries</h1>
      <p className="mt-3 max-w-2xl text-lg text-slate">
        Every campaign QR code and link leads to a treatment page with an enquiry form. Log what happened once a week, and see what your marketing brings in.
      </p>

      {/* Growth strip: measured counts kept apart from what the team reports. */}
      <section aria-labelledby="growth" className="mt-10 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2">
        <div className="bg-enamel p-6">
          <h2 id="growth" className="text-sm font-medium text-slate">
            Measured, last 4 weeks
          </h2>
          <dl className="mt-4 grid grid-cols-3 gap-4">
            {[
              ["QR scans", strip.observed.scans],
              ["Link clicks", strip.observed.clicks],
              ["Enquiries", strip.observed.enquiries],
            ].map(([k, v]) => (
              <div key={k as string}>
                <dt className="text-xs text-slate">{k}</dt>
                <dd className="mt-1 font-display text-4xl font-light tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="bg-enamel p-6">
          <h2 className="text-sm font-medium text-slate">Reported by your team</h2>
          {strip.reported ? (
            <dl className="mt-4 grid grid-cols-3 gap-4">
              {[
                ["Booked", strip.reported.booked],
                ["Started", strip.reported.started],
                [isOwner ? "Pipeline (est.)" : "Not proceeding", isOwner ? (strip.reported.pipelinePence !== null ? pounds(strip.reported.pipelinePence) : "Add values") : strip.reported.notProceeding],
              ].map(([k, v]) => (
                <div key={k as string}>
                  <dt className="text-xs text-slate">{k}</dt>
                  <dd className="mt-1 font-display text-4xl font-light tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-4 font-display text-2xl font-light text-slate">Unlogged</p>
          )}
          <p className="mt-3 text-sm text-slate">{strip.note}</p>
        </div>
      </section>

      <section className="mt-14" aria-labelledby="checkin">
        <h2 id="checkin" className="font-display text-3xl font-light">
          This week&apos;s check-in
        </h2>
        <p className="mt-2 text-slate">About a minute: mark each enquiry booked, started or not proceeding. Contact details are erased automatically when no longer needed.</p>
        <Checkin practiceId={practiceId} rows={rows} />
      </section>

      <section className="mt-16" aria-labelledby="pages">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="pages" className="font-display text-3xl font-light">
              Treatment pages
            </h2>
            <p className="mt-2 max-w-2xl text-slate">
              One page per treatment, with balanced information, fixed answers to common questions, an emergency notice and the enquiry form. A clinician approves each
              page. Nothing on it is written by AI for the visitor.
            </p>
          </div>
          <NewPage practiceId={practiceId} />
        </div>
        {setupGaps.length > 0 && (
          <p className="mt-5 rounded-xl bg-warn-soft px-4 py-3 text-sm text-warn">Before a page can go live, add {setupGaps.join(" and ")}.</p>
        )}
        {(pages ?? []).length ? (
          <ul className="mt-6 divide-y divide-line border-y border-line">
            {(pages ?? []).map((p) => (
              <li key={p.id as string} className="flex flex-wrap items-center justify-between gap-3 py-4">
                <div className="min-w-0">
                  <Link href={`/studio/${practiceId}/enquiries/pages/${p.id}`} className="font-medium hover:underline">
                    {TREATMENTS[p.treatment as Treatment]}
                  </Link>
                  <span className="ml-3 align-middle">
                    <Badge tone={p.status === "approved" ? "good" : "warn"}>{p.status === "approved" ? "Live" : "Draft"}</Badge>
                  </span>
                  {p.status === "approved" && <p className="mt-1 truncate text-xs text-slate">{landingUrl(p.slug as string)}</p>}
                </div>
                <Link href={`/studio/${practiceId}/enquiries/pages/${p.id}`} className="text-sm font-medium text-gold-deep underline underline-offset-4">
                  {p.status === "approved" ? "View" : "Edit and approve"}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-6 text-slate">No treatment pages yet. Until there is one, campaign links go to your website.</p>
        )}
      </section>

      {isOwner && (
        <section className="mt-16 grid gap-10 border-t border-line pt-10 lg:grid-cols-[1fr_2fr]" aria-labelledby="settings">
          <div>
            <h2 id="settings" className="font-display text-2xl font-light">
              Settings
            </h2>
            <p className="mt-2 text-sm text-slate">Only the owner sees these. Typical fees give your team&apos;s bookings an estimated value; they never appear to patients.</p>
          </div>
          <div className="space-y-8">
            <PhoneForm practiceId={practiceId} phone={(facts?.public_phone as string | null) ?? null} />
            <ValuesForm practiceId={practiceId} values={valueMap} />
          </div>
        </section>
      )}
      <p className="mt-12 text-xs text-slate">{practice.name}: enquiries are kept 60 days after a closed outcome and 180 days after the last update if still open.</p>
    </main>
  );
}
