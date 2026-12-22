import Link from "next/link";
import { notFound } from "next/navigation";
import { qrSvg, TREATMENTS, type LandingContent, type Treatment } from "@chairside/content";
import { landingUrl } from "@/lib/enquiries";
import { createShortLink, shortUrlFor } from "@/lib/links";
import { loadNotice } from "@/lib/notices";
import { requirePractice } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { NoticePanel } from "../../../notices/panel";
import { PageEditor } from "./editor";

export const dynamic = "force-dynamic";
export const metadata = { title: "Treatment page · Arc" };

export default async function TreatmentPageEditor({ params }: { params: Promise<{ practiceId: string; pageId: string }> }) {
  const { practiceId, pageId } = await params;
  const { role, userId } = await requirePractice(practiceId);
  const supabase = await createClient();
  const { data: page } = await supabase.from("landing_pages").select("id, slug, treatment, status, content, compliance").eq("id", pageId).eq("practice_id", practiceId).maybeSingle();
  if (!page) notFound();
  const live = page.status === "approved";
  const notice = await loadNotice(practiceId, { pageId });

  // A general-purpose link and QR for this page (posters, reception desk), tagged as the page itself.
  let share: { url: string; qr: string } | null = null;
  if (live) {
    const admin = createAdminClient();
    const { data: existing } = await admin.from("short_links").select("slug").eq("practice_id", practiceId).eq("format", "landing_page").eq("treatment_category", page.treatment).is("kit_id", null).is("disabled_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const slug =
      (existing?.slug as string | undefined) ??
      (await createShortLink({
        practiceId,
        userId,
        destination: landingUrl(page.slug as string),
        label: `${TREATMENTS[page.treatment as Treatment]} page`,
        campaign: `${page.treatment}-page`,
        tags: { kitId: null, format: "landing_page", treatment: page.treatment as string, hookAngle: null, speakerRole: "practice" },
      }).then((l) => l.slug).catch(() => null));
    if (slug) {
      const { data: brand } = await admin.from("practice_brand_profiles").select("color_primary").eq("practice_id", practiceId).maybeSingle();
      share = { url: shortUrlFor(slug), qr: await qrSvg(`${shortUrlFor(slug)}?q=1`, (brand?.color_primary as string | undefined) ?? "#1b2533") };
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-5 pb-24 pt-8 sm:px-8">
      <Link href={`/studio/${practiceId}/enquiries`} className="text-sm text-slate hover:text-ink">
        Back to enquiries
      </Link>
      <h1 className="mt-4 font-display text-[2.4rem] font-light leading-[1.05] sm:text-[3rem]">{TREATMENTS[page.treatment as Treatment]} page</h1>
      {live ? (
        <div className="mt-6 grid gap-6 rounded-2xl border border-line bg-enamel p-6 sm:grid-cols-[1fr_auto] sm:items-center">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ok">Live</p>
            <p className="mt-2 text-sm text-slate">
              Campaign QR codes and links for this treatment now lead here. To change the page, return it to draft; it goes offline until approved again.
            </p>
            <a href={landingUrl(page.slug as string)} target="_blank" rel="noreferrer" className="mt-3 inline-block break-all text-sm font-medium text-gold-deep underline underline-offset-4">
              Open the page
            </a>
            {share && <p className="mt-2 break-all text-xs text-slate">Short link for posters and the front desk: {share.url}</p>}
          </div>
          {share && (
            // eslint-disable-next-line react/no-danger
            <div className="h-36 w-36 rounded-xl bg-white p-2 ring-1 ring-line" aria-label="QR code for this page" dangerouslySetInnerHTML={{ __html: share.qr }} />
          )}
        </div>
      ) : (
        <p className="mt-3 max-w-2xl text-slate">Edit freely. The risks, alternatives and &ldquo;is it right for you&rdquo; sections must stay. A clinician or the owner approves the page to publish it.</p>
      )}
      {notice && !live && (
        <div className="mt-8">
          <NoticePanel practiceId={practiceId} subject={{ pageId: page.id as string }} view={notice} isOwner={role === "owner"} editHref="#edit" />
        </div>
      )}
      <PageEditor
        key={notice?.fingerprint}
        practiceId={practiceId}
        pageId={page.id as string}
        status={page.status as "draft" | "approved"}
        initial={page.content as LandingContent}
        waiting={notice ? !notice.passed || (notice.rating !== "green" && !notice.signed) : true}
        canApprove={role === "owner" || role === "clinician"}
      />
    </main>
  );
}
