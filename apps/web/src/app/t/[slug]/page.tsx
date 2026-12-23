import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CONTACT_WINDOWS, emergencyBanner, FORM_NOTICE, readableOn, telHref, TREATMENTS, type LandingContent, type Treatment } from "@chairside/content";
import { createAdminClient } from "@/lib/supabase/admin";
import { PhoneText } from "@/components/phone-text";
import { SkipLink } from "@/components/skip-link";
import { bannerLines } from "@/lib/banner-lines";
import { EnquiryForm } from "./enquiry-form";

export const dynamic = "force-dynamic";

async function load(slug: string) {
  if (!/^[23456789a-km-np-z]{6,12}$/.test(slug)) return null;
  const db = createAdminClient();
  const { data: page } = await db.from("landing_pages").select("practice_id, treatment, content").eq("slug", slug).eq("status", "approved").maybeSingle();
  if (!page) return null;
  const [{ data: practice }, { data: brand }] = await Promise.all([
    db.from("practices").select("name, nhs_status, public_phone").eq("id", page.practice_id).single(),
    db.from("practice_brand_profiles").select("color_primary").eq("practice_id", page.practice_id).maybeSingle(),
  ]);
  if (!practice) return null;
  return { page: page as { practice_id: string; treatment: Treatment; content: LandingContent }, practice, primary: (brand?.color_primary as string | undefined) ?? "#1b2533" };
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const d = await load((await params).slug);
  if (!d) return { title: "Page not available" };
  return { title: `${d.page.content.headline}`, description: d.page.content.intro.slice(0, 160) };
}

export default async function TreatmentPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ via?: string; c?: string }> }) {
  const { slug } = await params;
  const sp = await searchParams;
  const d = await load(slug);
  if (!d) notFound();
  const { page, practice, primary } = d;
  const c = page.content;
  // Practice colour on the button only when white text on it stays readable; otherwise ink.
  const buttonBg = readableOn(primary, "#FFFFFF", 4.5).toUpperCase() === "#FFFFFF" ? primary : "#1b2533";
  const nhs = practice.nhs_status === "nhs" ? "NHS" : practice.nhs_status === "private" ? "Private" : practice.nhs_status === "mixed" ? "NHS and private" : null;

  return (
    <div className="min-h-screen bg-surface text-ink">
      <SkipLink />
      <div className="h-1.5" style={{ backgroundColor: primary }} />
      <div className="border-b border-line bg-warn-soft px-5 py-1 text-sm text-ink sm:text-center" role="note">
        {bannerLines(emergencyBanner(practice.name, practice.public_phone as string | null)).map((line) => (
          <p key={line}>
            <PhoneText bigLinks>{line}</PhoneText>
          </p>
        ))}
      </div>
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl px-5 pb-24 pt-12 sm:px-8">
        <p className="text-sm font-medium text-slate">
          {practice.name}
          {nhs ? ` · ${nhs}` : ""}
        </p>
        <h1 className="mt-3 font-display text-[2.6rem] font-light leading-[1.05] hyphens-auto [overflow-wrap:anywhere] sm:text-[3.4rem]">{c.headline}</h1>
        <p className="mt-5 text-lg leading-relaxed text-slate"><PhoneText>{c.intro}</PhoneText></p>
        <div className="mt-6 flex flex-wrap gap-3">
          {practice.public_phone && (
            <a href={telHref(practice.public_phone as string)} className="inline-flex min-h-12 items-center rounded-full border border-ink px-6 py-2 text-[0.9375rem] font-semibold text-ink">
              Call {practice.public_phone as string}
            </a>
          )}
          <a href="#enquire" className="inline-flex min-h-12 items-center rounded-full border border-ink px-6 py-2 text-[0.9375rem] font-semibold text-ink">
            Ask about a consultation
          </a>
        </div>

        <div className="mt-12 space-y-10">
          {c.sections.map((s) => (
            <section key={s.heading}>
              <h2 className="font-display text-2xl font-normal">{s.heading}</h2>
              <p className="mt-3 leading-relaxed text-slate"><PhoneText>{s.body}</PhoneText></p>
            </section>
          ))}
        </div>

        {c.faqs.length > 0 && (
          <section className="mt-14">
            <h2 className="font-display text-2xl font-normal">Common questions</h2>
            <div className="mt-4 divide-y divide-line border-y border-line">
              {c.faqs.map((f) => (
                <details key={f.q} className="group py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium [&::-webkit-details-marker]:hidden">
                    {f.q}
                    <span aria-hidden="true" className="text-slate transition group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="mt-3 leading-relaxed text-slate"><PhoneText>{f.a}</PhoneText></p>
                </details>
              ))}
            </div>
          </section>
        )}

        <section className="mt-14 scroll-mt-6" id="enquire">
          <EnquiryForm
            formId={randomUUID()}
            page={slug}
            via={sp.via && /^[23456789a-km-np-z]{5,12}$/.test(sp.via) ? sp.via : null}
            channel={sp.c === "qr" || sp.c === "link" ? sp.c : null}
            treatment={page.treatment in TREATMENTS ? page.treatment : "general"}
            practiceName={practice.name}
            phone={practice.public_phone as string | null}
            buttonBg={buttonBg}
            notice={FORM_NOTICE}
            treatments={Object.entries(TREATMENTS)}
            windows={Object.entries(CONTACT_WINDOWS)}
          />
        </section>

        <footer className="mt-16 border-t border-line pt-6 text-xs leading-relaxed text-slate">
          <p>
            This page is general information, not advice for your situation. Whether a treatment is right for you is decided with a dentist at a consultation. Results vary
            from person to person.
          </p>
          <p className="mt-2">
            {practice.name} handles your enquiry. Your details are used only to reply to it and are deleted when no longer needed. Page provided through Arc.
          </p>
        </footer>
      </main>
    </div>
  );
}
