import Link from "next/link";
import { notFound } from "next/navigation";
import { FORMATS, framesFor, isDocumentFormat, isEmailFormat, PLATFORMS, platformsFor, type ContentFormat } from "@chairside/content";
import { ScheduleForm } from "../../schedule/schedule-form";
import { ITEM_COLUMNS, type ContentItemRow } from "@/lib/content/context";
import { shortUrlFor } from "@/lib/links";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { archiveContent } from "../actions";
import { ApproveButton, ContentEditor, LinkForm } from "./forms";
import { VideoExport } from "./video-export";

export const dynamic = "force-dynamic";

export default async function ItemPage({ params }: { params: Promise<{ practiceId: string; itemId: string }> }) {
  const { practiceId, itemId } = await params;
  const { role } = await requirePractice(practiceId);
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select(ITEM_COLUMNS).eq("id", itemId).eq("practice_id", practiceId).maybeSingle();
  if (!data) notFound();
  const item = data as ContentItemRow;
  const format = item.format as ContentFormat;
  const [{ data: link }, { data: brand }] = await Promise.all([
    item.short_link_id ? supabase.from("short_links").select("slug, destination").eq("id", item.short_link_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("practice_brand_profiles").select("color_primary, color_accent, color_surface, color_text, enforce_brand_theme_by_default").eq("practice_id", practiceId).single(),
  ]);
  const canApprove = role === "owner" || role === "clinician" || role === "super_admin";
  const dl = (k: string, inline = false) => `/app/${practiceId}/content/${itemId}/download/${k}${inline ? "?inline=1" : ""}`;
  const frames = framesFor(format, item.body);
  const visual = !isDocumentFormat(format);
  const video = format === "reel" || format === "tv_video";
  const v = Date.parse(item.approved_at ?? item.created_at) + JSON.stringify(item.body).length + (item.override_theme ? 1 : 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href={`/app/${practiceId}/content`} className="text-sm text-stone-500 hover:text-brand">
            ← Content
          </Link>
          <h1 className="mt-2 text-2xl font-semibold">{item.topic}</h1>
          <p className="text-sm text-stone-600">
            {FORMATS[format].label}
            {item.paper_size ? ` · ${item.paper_size === "LETTER" ? "US Letter" : item.paper_size}` : ""} · drafted by {item.engine === "bedrock" ? "Claude (Bedrock)" : "sandbox extractor"} · {item.status}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {canApprove && item.status !== "approved" && <ApproveButton practiceId={practiceId} itemId={itemId} disabled={!item.compliance_passed} />}
          {item.status === "approved" && <span className="rounded bg-green-100 px-3 py-1 text-sm text-green-900">Approved</span>}
          <form action={archiveContent.bind(null, practiceId, itemId)}>
            <button className="text-sm text-stone-500 underline">Archive</button>
          </form>
        </div>
      </div>

      <section className={`rounded-lg border p-4 text-sm ${item.compliance_passed ? "border-green-200 bg-green-50" : "border-amber-200 bg-amber-50"}`}>
        <h2 className="font-semibold">{item.compliance_passed ? "Compliance checks pass" : "Compliance: changes needed"} ({item.region.toUpperCase()})</h2>
        {item.compliance.findings?.length ? (
          <ul className="mt-2 space-y-1">
            {item.compliance.findings.map((f, i) => (
              <li key={i}>
                <span className={f.severity === "block" ? "font-medium text-red-800" : "text-amber-900"}>{f.severity === "block" ? "Must fix" : "Check"}:</span> {f.message}
                {f.excerpt && <span className="block pl-4 text-xs italic text-stone-600">{f.excerpt}</span>}
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-2 text-xs text-stone-600">Added to the asset: {item.compliance.disclosures?.join(" · ")}</p>
        <p className="mt-1 text-xs text-stone-500">Automated checks support, but don&apos;t replace, your professional judgement.</p>
      </section>

      {visual && (
        <section>
          <h2 className="font-semibold">Preview</h2>
          <div className="mt-3 flex gap-4 overflow-x-auto pb-2">
            {frames.map((_, i) => (
              <a key={i} href={dl(`frame-${i}.png`)} className="shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`${dl(`frame-${i}.svg`, true)}&v=${v}`} alt={`Frame ${i + 1}`} className={`${format === "tv_video" ? "h-48" : "h-72"} rounded-md border border-stone-200 bg-white`} />
                <span className="mt-1 block text-center text-xs text-brand underline">PNG {i + 1}</span>
              </a>
            ))}
          </div>
          {video && <VideoExport frameUrls={frames.map((_, i) => `${dl(`frame-${i}.svg`, true)}&v=${v}`)} seconds={frames.map((f) => f.seconds ?? 5)} format={format} filename={`${item.topic.slice(0, 40)}${item.status === "approved" ? "" : "-DRAFT"}`} />}
        </section>
      )}

      {format === "leaflet" && (
        <section className="space-y-2">
          <h2 className="font-semibold">Print-ready PDF</h2>
          <iframe src={`${dl("leaflet.pdf", true)}&v=${v}`} className="h-[600px] w-full rounded-md border border-stone-200 bg-white" title="Leaflet preview" />
          <a href={dl("leaflet.pdf")} className="inline-block rounded-md border border-stone-300 px-3 py-2 text-sm">
            Download PDF (3 mm bleed)
          </a>
        </section>
      )}
      {isEmailFormat(format) && (
        <section className="space-y-2">
          <h2 className="font-semibold">Newsletter</h2>
          <iframe src={`${dl("newsletter.html", true)}&v=${v}`} className="h-[600px] w-full rounded-md border border-stone-200 bg-white" sandbox="" title="Newsletter preview" />
          <a href={dl("newsletter.html")} className="inline-block rounded-md border border-stone-300 px-3 py-2 text-sm">
            Download HTML
          </a>
        </section>
      )}

      <section className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <ContentEditor
          practiceId={practiceId}
          itemId={itemId}
          body={item.body}
          format={format}
          overrideTheme={item.override_theme}
          themeOverride={item.theme_override}
          brand={brand!}
        />
        <div className="space-y-4">
          {item.status === "approved" && ["social_post", "carousel", "story"].includes(format) && (role === "owner" || role === "marketing" || role === "super_admin") && (
            <ScheduleForm
              practiceId={practiceId}
              itemId={itemId}
              caption={[item.body.caption, item.body.hashtags.join(" "), item.compliance.disclosures?.join(" · ")].filter(Boolean).join("\n\n").slice(0, 2200)}
              platforms={platformsFor(format).map((k) => ({ key: k, label: PLATFORMS[k].label }))}
            />
          )}
          <div className="rounded-lg border border-stone-200 bg-white p-4 text-sm">
            <h3 className="font-semibold">Short link &amp; QR</h3>
            {link ? (
              <div className="mt-2 space-y-2">
                <p className="break-all font-mono text-xs">{shortUrlFor(link.slug)}</p>
                <p className="break-all text-xs text-stone-500">→ {link.destination}</p>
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
          <div className="rounded-lg border border-stone-200 bg-white p-4 text-sm">
            <h3 className="font-semibold">Evidence</h3>
            {role === "super_admin" ? (
              <ul className="mt-2 space-y-1 text-xs text-stone-600">
                {(item.citations as Array<{ documentTitle: string; heading: string | null; evidenceLevel: string | null }>).map((c, i) => (
                  <li key={i}>
                    [{i + 1}] {c.documentTitle}
                    {c.heading ? ` — ${c.heading}` : ""}
                    {c.evidenceLevel ? ` (${c.evidenceLevel.replace(/_/g, " ")})` : ""}
                  </li>
                ))}
                {(item.citations as unknown[]).length === 0 && <li>Tier 2: mainstream UK guidance ({item.engine}).</li>}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-stone-600">Written from peer-reviewed clinical evidence and mainstream UK guidance, then checked against GDC and ASA rules.</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
