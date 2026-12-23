import Link from "next/link";
import { notFound } from "next/navigation";
import { FORMATS, framesFor, isDocumentFormat, isEmailFormat, PLATFORMS, platformsFor, type ContentFormat } from "@chairside/content";
import { ScheduleForm } from "../../schedule/schedule-form";
import { ITEM_COLUMNS, type ContentItemRow } from "@/lib/content/context";
import { editMark } from "@/lib/content/draft-text";
import { sourceNote, writtenBy } from "@/lib/content/sources";
import { shortUrlFor } from "@/lib/links";
import { loadNotice } from "@/lib/notices";
import { approvedLine, peopleIn } from "@/lib/people";
import { requirePractice } from "@/lib/practice";
import { approvedCaption, exportBlock } from "@/lib/signoff";
import { ayrshareConfigured } from "@/lib/social";
import { NoticePanel } from "@/app/studio/[practiceId]/notices/panel";
import { createClient } from "@/lib/supabase/server";
import { archiveContent, restoreContent } from "../actions";
import { UnsavedEdits } from "../unsaved-edits";
import { ReviewStrip } from "./review-strip";
import { ApproveButton, ContentEditor, CopyCaption, LinkForm } from "./forms";
import { VideoExport } from "./video-export";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ practiceId: string; itemId: string }> }) {
  const { practiceId, itemId } = await params;
  const { data } = await (await createClient()).from("content_items").select("topic").eq("id", itemId).eq("practice_id", practiceId).maybeSingle();
  return { title: `${(data?.topic as string | undefined) ?? "Design"} · Arc` };
}

export default async function ItemPage({ params }: { params: Promise<{ practiceId: string; itemId: string }> }) {
  const { practiceId, itemId } = await params;
  const { role } = await requirePractice(practiceId);
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select(`${ITEM_COLUMNS}, approved_by, approved_via`).eq("id", itemId).eq("practice_id", practiceId).maybeSingle();
  if (!data) notFound();
  const item = data as unknown as ContentItemRow & { approved_by: string | null; approved_via: string | null };
  const format = item.format as ContentFormat;
  const [{ data: link }, { data: brand }] = await Promise.all([
    item.short_link_id ? supabase.from("short_links").select("slug, destination").eq("id", item.short_link_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("practice_brand_profiles").select("color_primary, color_accent, color_surface, color_text, enforce_brand_theme_by_default").eq("practice_id", practiceId).single(),
  ]);
  const notice = item.status === "archived" ? null : await loadNotice(practiceId, { itemId });
  const approved = item.status === "approved";
  const archived = item.status === "archived";
  const mark = editMark(item.body);
  const people = await peopleIn(practiceId, [item.approved_by, mark?.by]);
  // Approved isn't enough on its own: consent can be withdrawn later. Nothing is offered to take away unless the database allows it.
  const blocked = approved ? await exportBlock(practiceId, itemId) : null;
  const caption = approved && !blocked && !isDocumentFormat(format) && format !== "tv_video" ? approvedCaption(item) : null;
  const mayApprove = role === "owner" || role === "clinician" || (role === "marketing" && notice?.rating === "green" && !notice.signoff.length);
  const waiting = notice ? !notice.passed || (notice.rating !== "green" && !notice.signed) : true;
  const dl = (k: string, inline = false) => `/app/${practiceId}/content/${itemId}/download/${k}${inline ? "?inline=1" : ""}`;
  const frames = framesFor(format, item.body);
  const visual = !isDocumentFormat(format);
  const video = format === "reel" || format === "tv_video";
  const v = Date.parse(item.approved_at ?? mark?.at ?? item.created_at) + JSON.stringify(item.body).length + (item.override_theme ? 1 : 0);

  return (
    <UnsavedEdits>
    <div className="space-y-8">
      <div>
        <Link href={`/app/${practiceId}/content`} className="text-sm text-slate/80 hover:text-brand">
          ← Content
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{item.topic}</h1>
        <p className="text-sm text-slate">
          {FORMATS[format].label}
          {item.paper_size ? ` · ${item.paper_size === "LETTER" ? "US Letter" : item.paper_size}` : ""} · {writtenBy(item.engine, Boolean(mark))} · {item.status}
        </p>
        {!archived && (
          <ReviewStrip notice={notice} approved={approved} canApprove={mayApprove} />
        )}
        {approved && (
          <p className="mt-3 inline-block rounded bg-green-100 px-3 py-1 text-sm text-green-900">
            {approvedLine({ by: item.approved_by ? (people.get(item.approved_by) ?? null) : null, at: item.approved_at, via: item.approved_via })}
          </p>
        )}
        {archived && (
          <form action={restoreContent.bind(null, practiceId, itemId)} className="mt-3 flex flex-wrap items-center gap-3 text-sm">
            <span>This design is archived.</span>
            <button className="min-h-11 rounded-md border border-stone-300 px-4 py-2">Bring it back as a draft</button>
          </form>
        )}
      </div>

      {visual && (
        <section>
          <h2 className="font-semibold">Preview</h2>
          <div className={frames.length > 1 ? `mt-3 grid gap-x-4 gap-y-6 ${format === "tv_video" ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4" : "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5"}` : "mt-3"}>
            {frames.map((f, i) => (
              <figure key={i} className={frames.length > 1 ? "min-w-0" : "grid gap-x-6 sm:grid-cols-[minmax(0,400px)_1fr]"}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`${dl(`frame-${i}.svg`, true)}&v=${v}`} alt={frames.length > 1 ? `${item.topic}, ${video ? "scene" : "slide"} ${i + 1} of ${frames.length}` : `${item.topic}, the picture`} className={`w-full rounded-md border border-stone-200 bg-white ${frames.length === 1 && format === "story" ? "max-w-[320px]" : "max-w-[400px]"}`} />
                <figcaption className="mt-3 min-w-0 text-sm [overflow-wrap:break-word]">
                  <span className="block text-xs text-slate">{frames.length > 1 ? `Words on ${video ? "scene" : "slide"} ${i + 1} of ${frames.length}` : "Words on the picture"}</span>
                  {f.heading && <span className="mt-1 block font-medium">{f.heading}</span>}
                  {f.body && <span className="mt-1 block whitespace-pre-line">{f.body}</span>}
                  {approved && !blocked && (
                    <a href={dl(`frame-${i}.png`)} className="mt-3 inline-flex min-h-11 items-center rounded-md border border-stone-300 px-4 py-2 text-sm">
                      Download picture{frames.length > 1 ? ` ${i + 1}` : ""}
                    </a>
                  )}
                </figcaption>
              </figure>
            ))}
          </div>
          {video && approved && <VideoExport frameUrls={frames.map((_, i) => `${dl(`frame-${i}.svg`, true)}&v=${v}`)} seconds={frames.map((f) => f.seconds ?? 5)} format={format} filename={`${item.topic.slice(0, 40)}${item.status === "approved" ? "" : "-DRAFT"}`} />}
        </section>
      )}

      {format === "leaflet" && (
        <section className="space-y-2">
          <h2 className="font-semibold">Print-ready PDF</h2>
          <iframe src={`${dl("leaflet.pdf", true)}&v=${v}`} className="h-[600px] w-full rounded-md border border-stone-200 bg-white" title="Leaflet preview" />
          {approved && (
            <a href={dl("leaflet.pdf")} className="inline-block rounded-md border border-stone-300 px-3 py-2 text-sm">
            Download PDF (3 mm bleed)
          </a>
          )}
        </section>
      )}
      {isEmailFormat(format) && (
        <section className="space-y-2">
          <h2 className="font-semibold">Newsletter</h2>
          <iframe src={`${dl("newsletter.html", true)}&v=${v}`} className="h-[600px] w-full rounded-md border border-stone-200 bg-white" sandbox="" title="Newsletter preview" />
          {approved && (
            <a href={dl("newsletter.html")} className="inline-block rounded-md border border-stone-300 px-3 py-2 text-sm">
            Download HTML
          </a>
          )}
        </section>
      )}

      {visual && format !== "tv_video" && (
        <section className="max-w-3xl space-y-2 text-sm">
          <h2 className="font-semibold">Caption</h2>
          <p className="whitespace-pre-line">{[item.body.caption, (item.body.hashtags ?? []).join(" ")].filter(Boolean).join("\n\n") || "No caption."}</p>
        </section>
      )}
      <p className="text-xs text-slate">
        {(notice?.disclosures ?? item.compliance.disclosures)?.length ? `Added to the caption: ${(notice?.disclosures ?? item.compliance.disclosures).join(" · ")}. ` : ""}Automated checks support, but don&apos;t replace, your professional judgement.
      </p>
      {caption && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <CopyCaption caption={caption} />
          </div>
          {!ayrshareConfigured() && <p className="text-sm text-slate">Posting from Arc isn&apos;t switched on yet. Post these yourself.</p>}
        </div>
      )}
      {blocked && <p className="text-sm text-red-700">{blocked}</p>}

      <section className="max-w-3xl text-sm">
        <h2 className="font-semibold">Where the words come from</h2>
        <p className="mt-2 text-slate">{sourceNote(item.engine, item.category, (item.citations as unknown[]).length, mark ? { name: people.get(mark.by)?.name ?? "a team member", at: mark.at } : null)}</p>
        {role === "super_admin" && (item.citations as unknown[]).length > 0 && (
          <ul className="mt-2 space-y-1 text-xs text-slate">
            {(item.citations as Array<{ documentTitle: string; heading: string | null; evidenceLevel: string | null }>).map((c, i) => (
              <li key={i}>
                [{i + 1}] {c.documentTitle}
                {c.heading ? `, ${c.heading}` : ""}
                {c.evidenceLevel ? ` (${c.evidenceLevel.replace(/_/g, " ")})` : ""}
              </li>
            ))}
          </ul>
        )}
      </section>

      {notice && <NoticePanel practiceId={practiceId} subject={{ itemId }} view={notice} isOwner={role === "owner"} editHref="#edit" />}
      {!approved && !archived && mayApprove && (
        <div id="approve" className="scroll-mt-24">
          <ApproveButton practiceId={practiceId} itemId={itemId} seen={notice?.fingerprint ?? ""} disabled={waiting} />
        </div>
      )}

      <section className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div id="edit">
        <ContentEditor
          key={notice?.fingerprint}
          practiceId={practiceId}
          itemId={itemId}
          body={item.body}
          format={format}
          overrideTheme={item.override_theme}
          themeOverride={item.theme_override}
          brand={brand!}
          approved={approved}
        />
        </div>
        <div className="space-y-4">
          {approved && notice?.rating !== "red" && ["social_post", "carousel", "story"].includes(format) && (role === "owner" || role === "marketing" || role === "super_admin") && (
            <ScheduleForm
              practiceId={practiceId}
              itemId={itemId}
              caption={approvedCaption(item)}
              platforms={platformsFor(format).map((k) => ({ key: k, label: PLATFORMS[k].label }))}
            />
          )}
          <div className="rounded-lg border border-stone-200 bg-white p-4 text-sm">
            <h3 className="font-semibold">Short link &amp; QR</h3>
            {link ? (
              <div className="mt-2 space-y-2">
                <p className="break-all font-mono text-xs">{shortUrlFor(link.slug)}</p>
                <p className="break-all text-xs text-slate/80">→ {link.destination}</p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={dl("qr.svg", true)} alt="QR code" className="h-32 w-32" />
                <div className="flex gap-3 text-xs">
                  <a href={dl("qr.svg")} className="text-brand underline">SVG</a>
                  <a href={dl("qr.png")} className="text-brand underline">PNG</a>
                </div>
              </div>
            ) : (
              <LinkForm practiceId={practiceId} itemId={itemId} />
            )}
          </div>
        </div>
      </section>

      {!archived && (
        <form action={archiveContent.bind(null, practiceId, itemId)} className="border-t border-stone-200 pt-6">
          <button className="min-h-11 rounded-md border border-stone-300 px-4 py-2 text-sm">Archive this design</button>
          <p className="mt-2 text-xs text-slate">{approved ? "Queued posts of it are cancelled. You can bring it back, but as a draft that needs approving again." : "You can bring it back afterwards."}</p>
        </form>
      )}
    </div>
    </UnsavedEdits>
  );
}
