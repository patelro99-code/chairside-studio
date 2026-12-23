import Link from "next/link";
import { growthStrip, type WeekRow } from "@chairside/content";
import { OpenCreateLink } from "./open-create";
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
import { campaignWaits, flagOf, homeLine, statusLabel, waitingFirst } from "@/lib/waiting";
import { AssetCard, type CardItem } from "./asset-card";
import { CommandBar, type Chip } from "./command-bar";
import { ConsentQueue } from "./consent-queue";
import { KitCard, type KitView } from "./kit-card";
import { PhotoCheck } from "./photo-check";
import { VideoDropTile } from "./video-drop";
import { WaitingList } from "./waiting-list";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create and review · Arc" };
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
  compliance: { findings?: Array<{ severity: string; message: string; fix?: string; source?: { label: string; url: string } }>; status?: ComplianceStatus; disclosures?: string[]; rating?: "green" | "amber" | "red"; signoff?: string[] };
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

  const [{ data: kits }, { data: items }, { data: commands }, { data: posts }, { data: openEdits }, { data: toCheck }, { data: profile }, flags, { data: drafts, count: draftCount }, { count: kitsReady }, { data: folders }] = await Promise.all([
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
    supabase.from("profiles").select("full_name").eq("id", userId).maybeSingle(),
    workspaceFlags(practiceId),
    // Every single design still waiting, however old, so home never says all is done while one waits.
    supabase.from("content_items").select("id, format, topic, status, compliance_passed, rating:compliance->>rating, created_at", { count: "exact" }).eq("practice_id", practiceId).is("kit_id", null).eq("status", "draft").order("created_at", { ascending: false }).limit(500),
    supabase.from("campaign_kits").select("id", { count: "exact", head: true }).eq("practice_id", practiceId).eq("status", "ready_for_review"),
    supabase.from("folder_mappings").select("id").eq("practice_id", practiceId).eq("enabled", true).limit(1),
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
      rating: r.compliance?.rating ?? null,
      needsClinician: (r.compliance?.signoff ?? ["unchecked"]).length > 0,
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
      items: its.map((r) => ({ id: r.id, format: r.format, status: r.status, compliancePassed: r.compliance_passed, complianceStatus: r.compliance?.status ?? null, rating: r.compliance?.rating ?? null, blockers: 0, scheduledFor: scheduled.get(r.id) ?? null })),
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
      canDownload: m.approvedCount > 0,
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
          .map((r) => ({ ...card(r), findings: r.compliance?.findings ?? [], badge: badgeFor({ compliancePassed: r.compliance_passed, complianceStatus: r.compliance?.status ?? null, rating: r.compliance?.rating ?? null }, review.isClinical) })),
      })),
    };
  }).map((v) => ({ ...v, cover: v.cover?.heading ? v.cover : null, risk: v.risk?.heading ? v.risk : null }));
  const waitingDesigns = waitingFirst((drafts ?? []).map((d) => ({ id: d.id as string, format: d.format as ContentFormat, topic: d.topic as string, status: d.status as string, compliance_passed: Boolean(d.compliance_passed), compliance: { rating: d.rating as string | null }, created_at: d.created_at as string })));
  const designsWaiting = Math.max(draftCount ?? 0, waitingDesigns.length);
  const campaignsWaiting = (kitsReady ?? 0) + kitViews.filter((k) => k.status !== "ready_for_review" && campaignWaits(k, k.tabs.flatMap((t) => t.items))).length;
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

  const { data: weekRows } = await supabase.from("value_summaries").select("*").eq("practice_id", practiceId).order("week_start", { ascending: false }).limit(6);
  const growth = growthStrip((weekRows ?? []) as WeekRow[]);
  const { count: pagesToApprove } = await supabase.from("landing_pages").select("id", { count: "exact", head: true }).eq("practice_id", practiceId).eq("status", "draft");
  let noDentist = false;
  const setupGaps: Array<{ text: string; href: string }> = [];
  if (practice.region === "uk") {
    if (!practice.nhs_status) setupGaps.push({ text: "say whether you're NHS, private or both", href: `/app/${practiceId}/onboarding` });
    const { data: named } = await supabase.from("practice_clinicians").select("registration_number").eq("practice_id", practiceId).eq("active", true);
    noDentist = (named ?? []).length === 0;
    if ((named ?? []).some((c) => !/^\d{4,6}$/.test((c.registration_number as string | null) ?? ""))) setupGaps.push({ text: "add your clinicians' GDC numbers", href: `/app/${practiceId}/clinicians` });
  }
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Europe/London" }).format(new Date()));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  return (
    <main className="mx-auto max-w-[1120px] px-6 pb-28">
      <header className="flex flex-wrap items-end justify-between gap-6 pt-12 sm:pt-16">
        <div>
          <p className="label">{practice.name}</p>
          <h1 className="mt-4 font-display text-[2.6rem] font-light leading-[1.05] sm:text-[3.2rem]">
            {greeting}
            {firstName ? `, ${firstName}` : ""}.
          </h1>
          <p className="mt-3 text-[15px] text-slate">
            {homeLine(
              { designs: designsWaiting, campaigns: campaignsWaiting, pages: pagesToApprove ?? 0, casesAndPhotos: consentCases.length + (toCheck ?? []).length },
              { role, hasWork: rows.length + kitViews.length + (commands ?? []).filter((c) => c.status === "done").length > 0, folderConnected: (folders ?? []).length > 0 },
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href={`/studio/${practiceId}/video`} className="rounded-full px-4 py-2 text-sm font-medium ring-1 ring-ink/15 hover:ring-ink/35">
            Video studio
          </Link>
          <Link href={`/studio/${practiceId}/photos`} className="rounded-full px-4 py-2 text-sm font-medium ring-1 ring-ink/15 hover:ring-ink/35">
            Photos
          </Link>
          <OpenCreateLink className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-surface hover:bg-ink/90">
            Create something new
          </OpenCreateLink>
        </div>
      </header>

      <Link
        href={`/studio/${practiceId}/enquiries`}
        className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-2 rounded-2xl border border-line bg-enamel px-6 py-4 text-sm hover:border-ink/25"
        aria-label="Growth over the last 4 weeks; open Enquiries"
      >
        <span className="font-medium text-ink">Last 4 weeks</span>
        <span className="text-slate">
          <span className="font-display text-xl text-ink tabular-nums">{growth.observed.scans}</span> QR scans
        </span>
        <span className="text-slate">
          <span className="font-display text-xl text-ink tabular-nums">{growth.observed.clicks}</span> link clicks
        </span>
        <span className="text-slate">
          <span className="font-display text-xl text-ink tabular-nums">{growth.observed.enquiries}</span> enquiries
        </span>
        <span className={`ml-auto ${growth.unlogged || pagesToApprove ? "text-warn" : "text-slate"}`}>{[growth.unlogged ? `${growth.unlogged} to log` : null, pagesToApprove ? `${pagesToApprove} treatment page${pagesToApprove === 1 ? "" : "s"} to approve` : null].filter(Boolean).join(" · ") ||
            (growth.observed.enquiries ? "Check-in up to date" : "Open Enquiries")}</span>
      </Link>



      {setupGaps.length > 0 && (
        <Link href={setupGaps[0].href} className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn/30 bg-warn-soft px-6 py-4 text-sm text-ink">
          <span>
            <strong className="font-semibold">One-time setup:</strong> {setupGaps.map((g) => g.text).join(" and ")}. Until then every design carries an amber notice.
          </span>
          <span className="font-medium underline underline-offset-4">Add now</span>
        </Link>
      )}
      {setupGaps.length === 0 && noDentist && isOwner && (
        <Link href={`/app/${practiceId}/clinicians`} className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-enamel px-6 py-4 text-sm text-ink">
          <span>
            <strong className="font-semibold">Next step:</strong> add a dentist and their GDC number.
          </span>
          <span className="font-medium underline underline-offset-4">Add a dentist</span>
        </Link>
      )}
      <ConsentQueue practiceId={practiceId} cases={consentCases} canConfirm={isClinical} />
      {isClinical && (toCheck ?? []).length > 0 && <PhotoCheck practiceId={practiceId} assetIds={(toCheck ?? []).map((a) => a.id)} />}

      <section className="mt-14">
        <div className="flex items-baseline justify-between border-b border-line pb-4">
          <h2 className="font-display text-[1.9rem] font-normal">Ready for review</h2>
          <span className="text-[13px] text-slate">{[designsWaiting ? `${designsWaiting} design${designsWaiting === 1 ? "" : "s"}` : "", kitViews.length ? `${kitViews.length} campaign${kitViews.length === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")}</span>
        </div>
        <WaitingList
          practiceId={practiceId}
          designs={waitingDesigns.slice(0, 10).map((d) => ({ id: d.id, title: d.topic, format: FORMATS[d.format].label.replace(/ \(.*\)$/, ""), flag: flagOf(d), status: statusLabel(d) }))}
          more={designsWaiting - Math.min(10, waitingDesigns.length)}
          canDismiss={canCreate}
        />
        {designsWaiting + kitViews.length === 0 && (
          <p className="py-10 text-[15px] text-slate">
            {(folders ?? []).length > 0 ? "No designs are waiting. When a new patient case arrives, its campaign appears here ready for you to sign off." : "No designs are waiting. Anything you make appears here until it's approved."}
          </p>
        )}
        <div className="mt-8 space-y-10">
          {kitViews.map((k) => (
            <KitCard key={k.id} practiceId={practiceId} kit={k} canApproveClinical={isClinical} canCreate={canCreate} editors={editors} />
          ))}
        </div>
      </section>

      <section className="mt-20">
        <ScheduleCalendar cal={calendar} basePath={`/studio/${practiceId}`} />
      </section>

      <details id="create" className="group mt-20 rounded-2xl border border-line bg-enamel open:bg-surface">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-6 py-5 [&::-webkit-details-marker]:hidden">
          <span>
            <span className="block font-display text-[1.6rem] font-normal leading-tight">Create something new</span>
            <span className="mt-1 block text-[13px] text-slate">Describe a campaign in a sentence, or make a video from a clip.</span>
          </span>
          <span aria-hidden className="grid h-9 w-9 shrink-0 place-items-center rounded-full ring-1 ring-ink/15 transition group-open:rotate-45">
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M8 3v10M3 8h10" /></svg>
          </span>
        </summary>
        <div className="border-t border-line px-6 pb-8 pt-6">
          <CommandBar practiceId={practiceId} chips={CHIPS} canAttach={isClinical} firstName={null} />
          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            <VideoDropTile practiceId={practiceId} />
            <Link href={`/studio/${practiceId}/video?item=latest`} className="flex items-center gap-4 rounded-2xl border border-line bg-enamel p-5 hover:border-ink/30">
              <span aria-hidden className="grid h-11 w-11 shrink-0 place-items-center rounded-full ring-1 ring-accent/60 text-gold-deep">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M10.5 9.5v5l4-2.5z" fill="currentColor" stroke="none" /></svg>
              </span>
              <span>
                <span className="block font-display text-[1.25rem] leading-tight">Turn a design into a Reel</span>
                <span className="block text-[13px] text-slate">Motion, transitions, voiceover and your closing card.</span>
              </span>
            </Link>
          </div>
        </div>
      </details>

      <div className="mt-20 space-y-14">
        {groups.length + loose.length > 0 && (
          <h2 className="border-b border-line pb-4 font-display text-[1.9rem] font-normal">Recent designs</h2>
        )}
        {groups.map(({ c, items: its }) => (
          <section key={c.id}>
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="max-w-3xl font-display text-[1.35rem] font-normal leading-snug">
                {c.origin === "autopilot_weekly" ? "Autopilot: " : ""}
                &ldquo;{c.prompt}&rdquo;
              </h3>
              <span className="text-xs text-slate/80">{new Date(c.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" })}</span>
            </div>
            {c.status === "failed" ? (
              <p className="rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad">This one didn&apos;t finish: {c.error}</p>
            ) : (
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {its.map((r) => (
                  <AssetCard key={r.id} practiceId={practiceId} item={card(r)} canApprove={canCreate} isClinical={isClinical} editors={editors} autoOpenEditor={edit === r.id} />
                ))}
              </div>
            )}
          </section>
        ))}
        {loose.length > 0 && (
          <section>
            <h3 className="mb-4 font-display text-[1.35rem] font-normal">More designs</h3>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {loose.slice(0, 12).map((r) => (
                <AssetCard key={r.id} practiceId={practiceId} item={card(r)} canApprove={canCreate} isClinical={isClinical} editors={editors} autoOpenEditor={edit === r.id} />
              ))}
            </div>
          </section>
        )}
        {rows.length === 0 && kitViews.length === 0 && (commands ?? []).length === 0 && (
          <p className="text-slate">Your designs will appear here. Open &ldquo;Create something new&rdquo; above and try one of the ideas.</p>
        )}
      </div>
    </main>
  );
}
