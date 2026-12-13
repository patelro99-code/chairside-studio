import Link from "next/link";
import {
  AESTHETICS,
  badgeFor,
  buildCalendar,
  FORMATS,
  framesFor,
  isEmailFormat,
  kitCardModel,
  parseAnchor,
  sortFeed,
  type ComplianceStatus,
  type ContentBody,
  type ContentFormat,
  type KitStatus,
} from "@chairside/content";
import { ScheduleCalendar } from "@/components/schedule-calendar";
import { workspaceFlags } from "@/lib/billing";
import { casesAwaitingConsent } from "@/lib/cases";
import { editorsFor } from "@/lib/editors";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { AssetCard, type CardItem } from "./asset-card";
import { CommandBar, type Chip } from "./command-bar";
import { ConsentQueue } from "./consent-queue";
import { KitCard, type KitView } from "./kit-card";
import { PhotoCheck } from "./photo-check";

export const dynamic = "force-dynamic";
// Commands can draft several assets (and call the model) in one request.
export const maxDuration = 300;

const CHIPS: Chip[] = [
  { icon: "", label: "Implant consultation pack", gradient: "", prompt: "Implant pack for patients considering replacing missing teeth: an Instagram carousel, a Reel, a story and an A5 leaflet about eating, speaking and smiling with confidence again, using our latest implant photos. Invite them to book a consultation." },
  { icon: "", label: "Invisalign Reel", gradient: "", prompt: "A Reel and carousel for adults thinking about straightening their teeth discreetly with Invisalign, focused on fitting it around work and life. Invite them to book a smile assessment." },
  { icon: "", label: "Bonding before & after", gradient: "", prompt: "A before and after carousel about composite bonding using our latest bonding photos, showing how small changes can make a smile look more even and natural." },
  { icon: "", label: "Whitening for the summer", gradient: "", prompt: "A carousel, story and newsletter about professional teeth whitening before summer events and weddings, explaining why dentist-led whitening is safer than shop kits." },
  { icon: "", label: "Veneers explained", gradient: "", prompt: "An Instagram carousel and A5 leaflet explaining porcelain veneers honestly: who they suit, what's involved, and the alternatives, for patients unhappy with the shape or colour of their teeth." },
  { icon: "", label: "Waiting-room loop", gradient: "", prompt: "A waiting-room TV loop introducing our cosmetic treatments (whitening, bonding, Invisalign, implants) with a QR code to book a consultation." },
];

const ASPECT: Record<ContentFormat, string> = {
  social_post: "aspect-[4/5]",
  carousel: "aspect-[4/5]",
  story: "aspect-[9/16]",
  reel: "aspect-[9/16]",
  tv_video: "aspect-video",
  leaflet: "aspect-[4/5]",
  newsletter: "aspect-[4/5]",
  gbp_post: "aspect-[4/3]",
  follow_up_email: "aspect-[4/5]",
};

interface Row {
  id: string;
  format: ContentFormat;
  topic: string;
  status: string;
  compliance_passed: boolean;
  compliance: { findings?: Array<{ severity: string; message: string; fix?: string }>; status?: ComplianceStatus; disclosures?: string[] };
  planned_for: string | null;
  aesthetic: keyof typeof AESTHETICS | null;
  command_id: string | null;
  origin: string;
  short_link_id: string | null;
  updated_at: string;
  body: ContentBody;
  media_asset_ids: string[] | null;
  edited_via: string | null;
  kit_id: string | null;
  created_at: string;
}

const ROW_COLUMNS = "id, format, topic, status, compliance_passed, compliance, planned_for, aesthetic, command_id, origin, short_link_id, updated_at, body, media_asset_ids, edited_via, kit_id, created_at";
const dt = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-GB", { ...o, timeZone: "Europe/London" });

export default async function StudioHome({ params, searchParams }: { params: Promise<{ practiceId: string }>; searchParams: Promise<{ edit?: string; cal?: string; d?: string }> }) {
  const { practiceId } = await params;
  const { edit, cal, d } = await searchParams;
  const { practice, role, userId } = await requirePractice(practiceId);
  const supabase = await createClient();
  const isOwner = role === "owner" || role === "super_admin";
  const isClinical = isOwner || role === "clinician";

  const [{ data: kits }, { data: items }, { data: commands }, { data: posts }, { data: openEdits }, { data: toCheck }, { count: clinicianCount }, { data: profile }, flags] = await Promise.all([
    supabase.from("campaign_kits").select("id, title, status, is_clinical, created_at, theme_override, case_id, consent_blocked_at, consent_block_reason").eq("practice_id", practiceId).neq("status", "archived").order("created_at", { ascending: false }).limit(12),
    supabase
      .from("content_items")
      .select(ROW_COLUMNS)
      .eq("practice_id", practiceId)
      .is("kit_id", null)
      .neq("status", "archived")
      .order("created_at", { ascending: false })
      .limit(30),
    supabase.from("studio_commands").select("id, prompt, origin, status, error, created_at").eq("practice_id", practiceId).order("created_at", { ascending: false }).limit(8),
    supabase.from("scheduled_posts").select("id, content_item_id, scheduled_for, status, caption, content_items(topic, format)").eq("practice_id", practiceId).in("status", ["queued", "published", "failed"]).order("scheduled_for"),
    supabase.from("content_item_edits").select("item_id").eq("practice_id", practiceId).eq("provider", "canva").eq("status", "open"),
    isClinical
      ? supabase.from("media_assets").select("id").eq("practice_id", practiceId).eq("status", "ready").eq("bucket", "clinical-media").eq("anonymisation_status", "needs_review").order("created_at", { ascending: false }).limit(8)
      : Promise.resolve({ data: [] as { id: string }[] }),
    supabase.from("practice_clinicians").select("id", { count: "exact", head: true }).eq("practice_id", practiceId).eq("active", true),
    supabase.from("profiles").select("full_name").eq("id", userId).maybeSingle(),
    workspaceFlags(practiceId),
  ]);

  const scheduled = new Map((posts ?? []).filter((p) => p.status !== "failed").map((p) => [p.content_item_id as string, p.scheduled_for as string]));
  const kitIds = (kits ?? []).map((k) => k.id as string);
  const [{ data: kitItems }, { data: requests }] = kitIds.length
    ? await Promise.all([
        supabase.from("content_items").select(ROW_COLUMNS).in("kit_id", kitIds).neq("status", "archived").order("created_at"),
        supabase.from("edit_requests").select("kit_id, note, status, response").in("kit_id", kitIds).in("status", ["open", "in_progress"]),
      ])
    : [{ data: [] }, { data: [] }];
  const consentCases = await casesAwaitingConsent(practiceId);
  const canvaOpen = new Set((openEdits ?? []).map((e) => e.item_id as string));
  const ed = editorsFor(flags.pro);
  const editors = { canva: ed.canva, adobe: ed.adobe_express, adobeClientId: process.env.NEXT_PUBLIC_ADOBE_EXPRESS_CLIENT_ID ?? null };
  const rows = (items ?? []) as Row[];
  const card = (r: Row): CardItem => {
    const frames = framesFor(r.format, r.body);
    const base = `/app/${practiceId}/content/${r.id}/download`;
    const v = encodeURIComponent(r.updated_at);
    const downloads =
      r.format === "leaflet"
        ? [{ label: "Print PDF", href: `${base}/leaflet.pdf` }]
        : isEmailFormat(r.format)
          ? [{ label: "Email HTML", href: `${base}/newsletter.html` }]
          : frames.slice(0, 10).map((_, i) => ({ label: frames.length > 1 ? `PNG ${i + 1}` : "PNG", href: `${base}/frame-${i}.png` }));
    if (r.short_link_id) downloads.push({ label: "QR code", href: `${base}/qr.png` });
    if (["reel", "story", "carousel", "tv_video", "social_post"].includes(r.format)) downloads.push({ label: "Make video", href: `/studio/${practiceId}/video?item=${r.id}` });
    return {
      id: r.id,
      format: r.format,
      formatLabel: FORMATS[r.format].label.replace(/ \(.*\)$/, ""),
      topic: r.topic,
      status: r.status,
      passed: r.compliance_passed,
      blocker: r.compliance?.findings?.find((f) => f.severity === "block")?.message ?? null,
      plannedFor: r.planned_for,
      scheduledFor: scheduled.get(r.id) ?? null,
      preview: `${base}/frame-0.svg?inline=1&v=${v}`,
      aspect: ASPECT[r.format],
      downloads,
      detailsHref: `/app/${practiceId}/content/${r.id}`,
      aestheticLabel: r.aesthetic ? AESTHETICS[r.aesthetic].label : null,
      aesthetic: r.aesthetic,
      title: r.body.title,
      callToAction: r.body.callToAction ?? "",
      frames: (r.body.frames ?? []).map((f) => ({ heading: f.heading, body: f.body })),
      hasPhoto: (r.media_asset_ids ?? []).length > 0,
      editedVia: r.edited_via,
      canvaOpen: canvaOpen.has(r.id),
    };
  };

  const canCreate = isClinical || role === "marketing";
  const { data: brandRow } = await supabase.from("practice_brand_profiles").select("color_primary").eq("practice_id", practiceId).maybeSingle();
  const brandPrimary = /^#[0-9a-f]{6}$/i.test((brandRow?.color_primary as string | undefined) ?? "") ? (brandRow!.color_primary as string).toUpperCase() : "#0F4C5C";
  const kitRows = (kitItems ?? []) as Row[];
  const kitViews: KitView[] = sortFeed(
    (kits ?? []).map((k) => ({ ...k, status: k.status as KitStatus, createdAt: k.created_at as string })),
  ).map((k) => {
    const its = kitRows.filter((r) => r.kit_id === k.id);
    const review = {
      id: k.id as string,
      title: k.title as string,
      status: k.status,
      isClinical: k.is_clinical as boolean,
      createdAt: k.createdAt,
      openEditRequests: 0,
      items: its.map((r) => ({ id: r.id, format: r.format, status: r.status, compliancePassed: r.compliance_passed, complianceStatus: r.compliance?.status ?? null, blockers: 0, scheduledFor: scheduled.get(r.id) ?? null })),
    };
    const m = kitCardModel(review, { canApproveClinical: isClinical });
    const frames = its.flatMap((r) => r.body.frames ?? []);
    const find = (re: RegExp) => frames.find((f) => re.test(`${f.heading} ${f.body}`)) ?? null;
    return {
      id: review.id,
      title: review.title,
      status: k.status,
      statusLabel: m.statusLabel,
      isClinical: review.isClinical,
      createdLabel: dt(k.createdAt, { dateStyle: "medium" }),
      counts: m.counts,
      approvedCount: m.approvedCount,
      total: m.total,
      primary: m.primary,
      canDownload: review.isClinical ? ["approved", "scheduled"].includes(k.status) || m.approvedCount > 0 : !["generating", "failed"].includes(k.status),
      packHref: `/app/${practiceId}/kits/${review.id}/pack`,
      disclosures: [...new Set(its.flatMap((r) => r.compliance?.disclosures ?? []))],
      cover: review.isClinical ? (({ heading, body }) => ({ heading, body }))(find(/patient.s consent|one patient.s case/i) ?? { heading: "", body: "" }) : null,
      risk: (({ heading, body }) => ({ heading, body }))(find(/is it right for you/i) ?? { heading: "", body: "" }),
      themeAccent: ((k.theme_override as { color_primary?: string } | null)?.color_primary as string | undefined) ?? null,
      brandPrimary: brandPrimary,
      caseId: (k.case_id as string | null) ?? null,
      consentBlocked: k.consent_blocked_at ? ((k.consent_block_reason as string | null) ?? "Consent withdrawn") : null,
      openRequests: (requests ?? []).filter((q) => q.kit_id === k.id).map((q) => ({ note: q.note as string, status: q.status as string, response: (q.response as string | null) ?? null })),
      tabs: m.tabs.map((t) => ({
        format: t.format,
        label: t.label,
        badge: t.badge,
        items: its
          .filter((r) => t.itemIds.includes(r.id))
          .map((r) => ({ ...card(r), findings: r.compliance?.findings ?? [], badge: badgeFor({ compliancePassed: r.compliance_passed, complianceStatus: r.compliance?.status ?? null }, review.isClinical) })),
      })),
    };
  }).map((v) => ({ ...v, cover: v.cover?.heading ? v.cover : null, risk: v.risk?.heading ? v.risk : null }));
  const toReview = kitViews.filter((k) => k.status === "ready_for_review" || k.status === "generating").length;
  const calendar = buildCalendar(
    cal === "week" ? "week" : "month",
    parseAnchor(d),
    (posts ?? []).map((p) => {
      const ci = (Array.isArray(p.content_items) ? p.content_items[0] : p.content_items) as { topic?: string; format?: string } | null;
      return { id: p.id as string, at: p.scheduled_for as string, title: ci?.topic ? ci.topic.replace(/_/g, " ") : ((p.caption as string | null) ?? "Post").slice(0, 40), format: ci?.format ?? "", status: p.status as string };
    }),
  );

  const groups = (commands ?? [])
    .map((c) => ({ c, items: rows.filter((r) => r.command_id === c.id) }))
    .filter((g) => g.items.length || g.c.status !== "done");
  const loose = rows.filter((r) => !r.command_id || !(commands ?? []).some((c) => c.id === r.command_id));
  const firstName = ((profile?.full_name as string | null | undefined) ?? "").split(/\s+/).find((w: string) => w && !/^dr\.?$/i.test(w)) ?? null;

  return (
    <main className="mx-auto max-w-7xl px-6 pb-24">
      <section className="pt-10 sm:pt-14">
        <CommandBar practiceId={practiceId} chips={CHIPS} canAttach={isClinical} firstName={firstName} />
        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          <Link href={`/studio/${practiceId}/video`} className="group flex items-center gap-4 rounded-3xl bg-ink p-5 text-white hover:bg-black">
            <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gum text-ink">
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="currentColor"><path d="M8 5.5v13l11-6.5z" /></svg>
            </span>
            <span>
              <span className="block font-display text-lg font-semibold">Make a patient testimonial video</span>
              <span className="block text-sm text-white/70">Upload a phone clip. Arc makes it a branded Reel.</span>
            </span>
          </Link>
          <Link href={`/studio/${practiceId}/video?item=latest`} className="group flex items-center gap-4 rounded-3xl bg-white p-5 ring-1 ring-line hover:ring-stone-400">
            <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-surface">
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8"><rect x="6" y="2.5" width="12" height="19" rx="3" /><path d="M10.5 9.5v5l4-2.5z" fill="currentColor" stroke="none" /></svg>
            </span>
            <span>
              <span className="block font-display text-lg font-semibold">Turn a design into a Reel</span>
              <span className="block text-sm text-stone-600">Motion, transitions and your closing card, in one click.</span>
            </span>
          </Link>
        </div>
      </section>

      <header className="mt-16 flex flex-wrap items-end justify-between gap-4 border-t border-line pt-10">
        <div>
          <h2 className="font-display text-3xl font-semibold text-ink">Ready for review</h2>
          <p className="mt-1 text-sm text-stone-600">
            {toReview ? `${toReview} campaign${toReview === 1 ? "" : "s"} waiting for you.` : "You're all caught up. New patient cases appear here automatically."}
          </p>
        </div>
      </header>

      {(clinicianCount ?? 0) === 0 || !practice.nhs_status ? (
        <div className="mx-auto mt-8 max-w-3xl rounded-2xl bg-white px-5 py-3 text-sm text-stone-700 ring-1 ring-line">
          <strong>One-time setup:</strong> {(clinicianCount ?? 0) === 0 ? "add your clinicians' GDC numbers" : "add your NHS/private status"} so every design carries the right disclosure.{" "}
          <Link className="font-semibold text-accent underline" href={(clinicianCount ?? 0) === 0 ? `/app/${practiceId}/clinicians` : `/app/${practiceId}/onboarding`}>
            Do it now
          </Link>
        </div>
      ) : null}

      <ConsentQueue practiceId={practiceId} cases={consentCases} canConfirm={isClinical} />
      {isClinical && (toCheck ?? []).length > 0 && <PhotoCheck practiceId={practiceId} assetIds={(toCheck ?? []).map((a) => a.id)} />}

      <div className="mt-8 space-y-8">
        {kitViews.map((k) => (
          <KitCard key={k.id} practiceId={practiceId} kit={k} canApproveClinical={isClinical} canCreate={canCreate} editors={editors} />
        ))}
      </div>

      <div className="mt-12">
        <ScheduleCalendar cal={calendar} basePath={`/studio/${practiceId}`} />
      </div>

      <div className="mt-14 space-y-14">
        {groups.map(({ c, items: its }) => (
          <section key={c.id}>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="max-w-3xl text-lg font-semibold text-stone-900">
                {c.origin === "autopilot_weekly" ? "Autopilot · " : ""}
                <span className="text-stone-500">“</span>
                {c.prompt}
                <span className="text-stone-500">”</span>
              </h2>
              <span className="text-xs text-stone-500">{new Date(c.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}</span>
            </div>
            {c.status === "failed" ? (
              <p className="rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-800">This one didn&apos;t finish: {c.error}</p>
            ) : (
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {its.map((r) => (
                  <AssetCard key={r.id} practiceId={practiceId} item={card(r)} canApprove={isClinical} editors={editors} autoOpenEditor={edit === r.id} />
                ))}
              </div>
            )}
          </section>
        ))}
        {loose.length > 0 && (
          <section>
            <h2 className="mb-4 text-lg font-semibold text-stone-900">More designs</h2>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {loose.slice(0, 12).map((r) => (
                <AssetCard key={r.id} practiceId={practiceId} item={card(r)} canApprove={isClinical} editors={editors} autoOpenEditor={edit === r.id} />
              ))}
            </div>
          </section>
        )}
        {rows.length === 0 && kitViews.length === 0 && (commands ?? []).length === 0 && (
          <p className="text-center text-stone-500">Your designs will appear here. Try one of the ideas above to see it in seconds.</p>
        )}
      </div>
    </main>
  );
}
