import Link from "next/link";
import { HeroReel } from "@/components/hero-reel";
import { PaperFrame, PhoneFrame, TvFrame } from "@/components/mockups";
import { Logo } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { homeFor } from "@/lib/routes";
import { showcase } from "@/lib/showcase";
import { PilotForm } from "./pilot-form";

export const metadata = {
  title: "Arc · Clinical marketing as considered as your dentistry",
  description:
    "Arc turns the clinical photographs and patient videos your practice already takes into studio-grade content for private patients, checked against GDC and ASA guidance and released only with clinician sign-off. Private pilot, by invitation.",
  robots: { index: true, follow: true },
};

const PILLARS = [
  {
    n: "Pillar 1",
    title: "Autonomous clinical capture",
    points: [
      "Connect the folder your intraoral camera or DSLR already saves to. New cases arrive on their own.",
      "Location and camera details are removed on arrival; patient images are pseudonymised.",
      "Before/after pairs are matched, framed and locked so results are never retouched.",
    ],
  },
  {
    n: "Pillar 2",
    title: "Studio-grade brand craft",
    points: [
      "Carousels, Reels, stories, leaflets and waiting-room screens, set in your colours and type.",
      "Patient testimonials and team videos edited on your computer, with captions and your closing card.",
      "Copy written for people weighing private treatment: honest, specific and warm.",
    ],
  },
  {
    n: "Pillar 3",
    title: "Built-in UK GDC & ASA governance",
    points: [
      "Every word and frame is checked against GDC guidance and the ASA's CAP Code before you see it.",
      "Nothing is published without a named clinician's sign-off.",
      "Consent is recorded per patient, per channel, and can be withdrawn in one click.",
    ],
  },
];

const COMMITMENTS = [
  ["Patient data stays in London", "Your database, photo storage and the app itself run in UK data centres (London)."],
  ["Results are never retouched", "Clinical and before/after photographs can be cropped and framed, never filtered or edited with AI."],
  ["A clinician signs off everything", "Clinical content waits for an owner or clinician to approve it. Nothing goes out on its own."],
  ["Consent you can prove", "An append-only consent record per patient and channel, with one-click withdrawal and scheduled takedown."],
  ["Pseudonymised by default", "Images are stripped of location and camera details and filed without patient names."],
  ["Honest copy only", "No guarantees, no “pain-free”, no superlatives. Risks and alternatives are always mentioned."],
];

export default async function Home() {
  const [user, s] = await Promise.all([getSessionUser(), showcase()]);
  const studio = user ? homeFor(user) : "/login";

  return (
    <div className="bg-surface text-ink">
      <header className="sticky top-0 z-40 border-b border-line bg-surface/90 backdrop-blur">
        <nav className="mx-auto flex max-w-[1040px] items-center justify-between px-6 py-4">
          <Logo />
          <div className="flex items-center gap-1 sm:gap-2">
            <a href="#pillars" className="hidden rounded-full px-3 py-2 text-sm text-slate hover:text-ink md:inline-flex">
              Approach
            </a>
            <a href="#governance" className="hidden rounded-full px-3 py-2 text-sm text-slate hover:text-ink md:inline-flex">
              Governance
            </a>
            <Link href={studio} className="rounded-full px-4 py-2 text-sm font-medium text-ink ring-1 ring-ink/15 hover:ring-ink/35">
              {user ? "Open your studio" : "Sign in"}
            </Link>
            <a href="#invite" className="hidden rounded-full bg-accent px-5 py-2 text-sm font-semibold text-ink hover:brightness-105 sm:inline-flex">
              Request an invitation
            </a>
          </div>
        </nav>
      </header>

      {/* Hero */}
      <section className="bg-parchment">
        <div className="mx-auto grid max-w-[1040px] items-center gap-14 px-6 py-20 lg:grid-cols-[1.25fr_1fr] lg:py-24">
          <div>
            <p className="label">Private pilot, by invitation</p>
            <h1 className="mt-6 font-display text-[2.9rem] font-light leading-[1.04] sm:text-[3.75rem]">
              Clinical marketing as considered as <em className="font-normal italic text-gold-deep">your dentistry.</em>
            </h1>
            <p className="mt-7 max-w-[34rem] text-[18px] leading-[1.65] text-slate">
              Arc turns the clinical photographs and patient videos your practice already takes into studio-grade content for private patients. Crafted in your brand, checked against GDC and ASA guidance, and released only when a clinician signs it off.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <a href="#invite" className="rounded-full bg-ink px-6 py-3 text-sm font-semibold text-surface hover:bg-ink/90">
                Request an invitation
              </a>
              <Link href={studio} className="rounded-full px-6 py-3 text-sm font-semibold text-ink ring-1 ring-ink/15 hover:ring-ink/35">
                {user ? "Open your studio" : "Sign in to your studio"}
              </Link>
            </div>
            <ul className="mt-12 grid gap-6 border-t border-line pt-7 sm:grid-cols-3">
              {[
                ["Stored in London", "UK data centres for data and photos."],
                ["Never retouched", "Clinical results stay as taken."],
                ["Clinician sign-off", "Nothing publishes on its own."],
              ].map(([t, d]) => (
                <li key={t}>
                  <p className="text-sm font-semibold">{t}</p>
                  <p className="mt-1 text-sm leading-snug text-slate">{d}</p>
                </li>
              ))}
            </ul>
          </div>
          <figure className="relative mx-auto w-full max-w-[18.5rem]">
            <div className="relative">
              <div aria-hidden className="absolute -right-3 -top-3 h-full w-full rounded-[2.4rem] border border-accent/50" />
              <PhoneFrame>
                <div className="aspect-[9/16] bg-ink">
                  <HeroReel frames={s.reel} practiceName={s.practice} disclosure={s.disclosure} />
                </div>
              </PhoneFrame>
            </div>
            <figcaption className="mt-6 text-center text-xs leading-relaxed text-slate">A Reel made in Arc, playing live. Fictional practice; illustrated smiles.</figcaption>
          </figure>
        </div>
      </section>

      {/* Three pillars */}
      <section id="pillars" className="py-24 sm:py-28">
        <div className="mx-auto max-w-[1040px] px-6">
          <p className="label">Three pillars</p>
          <h2 className="mt-5 max-w-2xl font-display text-[2.4rem] font-light leading-[1.1] sm:text-5xl">Everything a principal would insist on, already done.</h2>
          <span className="rule mt-6" />
          <div className="mt-12 grid gap-5 md:grid-cols-3">
            {PILLARS.map((p) => (
              <article key={p.title} className="rounded-2xl border border-line bg-enamel p-7">
                <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate">{p.n}</p>
                <h3 className="mt-2 font-display text-[1.65rem] font-normal leading-tight">{p.title}</h3>
                <ul className="mt-5 space-y-3">
                  {p.points.map((pt) => (
                    <li key={pt} className="grid grid-cols-[1rem_1fr] gap-2 text-[14px] leading-relaxed text-slate">
                      <svg viewBox="0 0 16 16" aria-hidden className="mt-1 h-3.5 w-3.5 text-gold-deep">
                        <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Credentials strip */}
      <div className="bg-ink">
        <ul className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-center gap-x-6 gap-y-2 px-6 py-6 text-[13px] text-accent">
          {["Pseudonymised clinical images", "Metadata removed on arrival", "Hosted in London", "Append-only consent record", "GDC & ASA checks on every word"].map((t, i) => (
            <li key={t} className="flex items-center gap-6">
              {i > 0 && <span aria-hidden className="hidden h-3 w-px bg-accent/40 sm:block" />}
              {t}
            </li>
          ))}
        </ul>
      </div>

      {/* The work */}
      <section className="py-24 sm:py-28">
        <div className="mx-auto max-w-[1040px] px-6">
          <p className="label">The work</p>
          <h2 className="mt-5 max-w-2xl font-display text-[2.4rem] font-light leading-[1.1] sm:text-5xl">One case. Every place a patient looks.</h2>
          <span className="rule mt-6" />
          <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-slate">
            Instagram and TikTok, your website, the newsletter, the reception desk and the waiting-room screen, each piece designed for where it lives, and every piece carrying the right disclosure.
          </p>
          <div className="mt-14 grid items-end gap-12 lg:grid-cols-[1.5fr_1fr]">
            <figure>
              <TvFrame className="w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.tv} alt="Waiting-room screen slide about dental implants with a QR code to book" className="h-full w-full object-cover" />
              </TvFrame>
              <figcaption className="mt-5 text-sm text-slate">Waiting-room screen, with a code to book.</figcaption>
            </figure>
            <figure className="mx-auto w-full max-w-[15rem]">
              <PaperFrame className="-rotate-2" label="A5">
                <div className="flex h-full flex-col">
                  <div className="bg-ink px-4 pb-5 pt-6 text-surface">
                    <p className="font-display text-[17px] leading-tight">{s.leaflet.title}</p>
                  </div>
                  <div className="flex-1 space-y-2 px-4 py-3">
                    {s.leaflet.sections.slice(0, 3).map((sec) => (
                      <div key={sec.heading}>
                        <p className="text-[8px] font-bold text-ink">{sec.heading}</p>
                        <p className="line-clamp-3 text-[7px] leading-snug text-slate">{sec.body}</p>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-end justify-between bg-ink px-4 py-2">
                    <p className="max-w-[70%] text-[6px] leading-tight text-surface/85">{s.disclosure}</p>
                    <span className="h-8 w-8 rounded bg-white p-0.5" dangerouslySetInnerHTML={{ __html: s.qr }} />
                  </div>
                </div>
              </PaperFrame>
              <figcaption className="mt-6 text-center text-sm text-slate">Print-ready reception leaflet.</figcaption>
            </figure>
          </div>
        </div>
      </section>

      {/* Governance / risk reversal */}
      <section id="governance" className="bg-parchment py-24 sm:py-28">
        <div className="mx-auto max-w-[1040px] px-6">
          <p className="label">Governance</p>
          <h2 className="mt-5 max-w-2xl font-display text-[2.4rem] font-light leading-[1.1] sm:text-5xl">Your registration is worth more than any post.</h2>
          <span className="rule mt-6" />
          <dl className="mt-12 grid gap-x-14 md:grid-cols-2">
            {COMMITMENTS.map(([t, d]) => (
              <div key={t} className="border-t border-line py-6">
                <dt className="font-display text-[1.45rem] font-normal">{t}</dt>
                <dd className="mt-2 text-[15px] leading-relaxed text-slate">{d}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* How the pilot works: a real sequence */}
      <section className="py-24 sm:py-28">
        <div className="mx-auto max-w-[1040px] px-6">
          <p className="label">The private pilot</p>
          <h2 className="mt-5 max-w-2xl font-display text-[2.4rem] font-light leading-[1.1] sm:text-5xl">Three steps to your first campaign.</h2>
          <span className="rule mt-6" />
          <ol className="mt-12 grid gap-10 md:grid-cols-3">
            {[
              ["Request an invitation", "Tell us about your practice. We're working with a small group of UK practices."],
              ["Set up in one conversation", "Your brand, your clinicians' GDC numbers and the folder your photos already go to."],
              ["Review, sign off, publish", "Campaigns arrive ready for review. You approve; Arc schedules them."],
            ].map(([t, d], i) => (
              <li key={t}>
                <span className="font-display text-5xl font-light text-accent">{i + 1}</span>
                <p className="mt-3 text-[15px] font-semibold">{t}</p>
                <p className="mt-2 text-[15px] leading-relaxed text-slate">{d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Invitation */}
      <section id="invite" className="pb-24 sm:pb-28">
        <div className="mx-auto max-w-[1040px] px-6">
          <div className="grid gap-12 rounded-[1.75rem] bg-ink p-8 text-surface sm:p-12 lg:grid-cols-[1fr_1.2fr]">
            <div>
              <p className="label text-accent">By invitation</p>
              <h2 className="mt-5 font-display text-[2.4rem] font-light leading-[1.1]">Join the private pilot.</h2>
              <p className="mt-5 max-w-sm text-[15px] leading-relaxed text-surface/70">No obligation. We&apos;ll reply personally if there&apos;s a place for your practice.</p>
            </div>
            <PilotForm />
          </div>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1040px] flex-wrap items-center justify-between gap-4 px-6 py-10 text-[13px] text-slate">
          <p>© {new Date().getFullYear()} Arc. Examples use a fictional practice and illustrations. Arc does not give clinical advice.</p>
          <Link href="/login" className="font-medium text-ink hover:text-gold-deep">
            Sign in
          </Link>
        </div>
      </footer>
    </div>
  );
}
