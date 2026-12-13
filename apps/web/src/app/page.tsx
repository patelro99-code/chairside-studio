import Link from "next/link";
import { HeroReel } from "@/components/hero-reel";
import { PaperFrame, PhoneFrame, TvFrame } from "@/components/mockups";
import { Logo } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { homeFor } from "@/lib/routes";
import { showcase } from "@/lib/showcase";
import { PilotForm } from "./pilot-form";

export const metadata = {
  title: "Arc · Every smile you create deserves to be seen",
  description: "Arc turns your clinical photos and patient videos into Reels, testimonials and leaflets that help private patients choose you. GDC and ASA checks built in. Invite-only UK pilot.",
  robots: { index: true, follow: true },
};

export default async function Home() {
  const [user, s] = await Promise.all([getSessionUser(), showcase()]);
  const studio = user ? homeFor(user) : "/login";

  return (
    <div className="overflow-x-hidden bg-surface text-ink">
      <header className="absolute inset-x-0 top-0 z-40">
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-5">
          <Logo />
          <div className="flex items-center gap-2">
            <Link href={studio} className="rounded-full px-4 py-2 text-sm font-medium text-stone-700 hover:text-ink">
              {user ? "Open Arc" : "Sign in"}
            </Link>
            <a href="#invite" className="hidden rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-white hover:bg-black sm:inline-flex">
              Request an invitation
            </a>
          </div>
        </nav>
      </header>

      {/* Hero: the product itself, playing. */}
      <section className="relative">
        <svg aria-hidden viewBox="0 0 1440 320" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 bottom-0 h-36 w-full sm:h-56 lg:h-72">
          <path d="M-40 40 C 380 330, 1060 330, 1480 40" fill="none" stroke="var(--color-gum)" strokeWidth="34" strokeLinecap="round" pathLength={1} className="arc-draw" />
        </svg>
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-6 pb-44 pt-32 lg:grid-cols-[1.15fr_1fr] lg:pb-52 lg:pt-40">
          <div className="max-w-2xl">
            <h1 className="font-display text-[2.75rem] font-semibold leading-[0.95] sm:text-7xl lg:text-[5.6rem]">Every smile you create deserves to be seen.</h1>
            <p className="mt-8 max-w-xl text-xl leading-relaxed text-stone-700">
              Arc turns your clinical photos and patient videos into Reels, testimonials and leaflets that help people choose you for implants, aligners, bonding and whitening. Ready to post, on brand, and checked against GDC and ASA rules.
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-4">
              <a href="#invite" className="rounded-full bg-accent px-7 py-4 text-base font-semibold text-white shadow-lg shadow-indigo-900/15 hover:brightness-110">
                Request an invitation
              </a>
              <Link href={studio} className="rounded-full px-5 py-4 text-base font-medium text-ink ring-1 ring-ink/15 hover:ring-ink/40">
                {user ? "Open Arc" : "Sign in"}
              </Link>
            </div>
            <p className="mt-6 text-sm text-stone-500">Invite-only pilot with a small group of UK practices.</p>
          </div>
          <div className="relative mx-auto w-full max-w-[19rem]">
            <PhoneFrame>
              <div className="aspect-[9/16] bg-[#1E3A5F]">
                <HeroReel frames={s.reel} practiceName={s.practice} disclosure={s.disclosure} />
              </div>
            </PhoneFrame>
            <p className="mt-5 text-center text-sm text-stone-500">Made in Arc, playing live. Fictional practice, illustrated smiles.</p>
          </div>
        </div>
      </section>

      {/* Patients choose people. */}
      <section className="bg-enamel py-24 lg:py-32">
        <div className="mx-auto max-w-7xl px-6">
          <h2 className="max-w-3xl font-display text-5xl font-semibold leading-[1.02] sm:text-6xl">Private patients decide long before they call.</h2>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-stone-600">
            They scroll your Instagram, watch your Reels and look for people like them. Arc keeps that story coming every week, so the patient who has been thinking about their smile for months finally books.
          </p>
          <dl className="mt-16 grid gap-x-12 gap-y-10 border-t border-line pt-10 md:grid-cols-3">
            {[
              ["Real people, real results", "Turn a patient's phone video into a polished testimonial, with their words on screen and your brand around it."],
              ["A week of content from one sentence", "Ask for an implant education pack and get the carousel, the Reel, the story and the reception leaflet together."],
              ["Compliance you never think about", "No guarantees, no “pain-free”, the right GDC numbers and disclosures. Arc checks every word and every frame."],
            ].map(([t, d]) => (
              <div key={t}>
                <dt className="font-display text-2xl font-semibold">{t}</dt>
                <dd className="mt-3 leading-relaxed text-stone-600">{d}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Testimonial video. */}
      <section className="py-24 lg:py-32">
        <div className="mx-auto grid max-w-7xl items-center gap-16 px-6 lg:grid-cols-2">
          <figure className="relative mx-auto w-full max-w-sm">
            <PhoneFrame>
              <div className="relative aspect-[9/16] overflow-hidden bg-gradient-to-b from-[#E9D5C3] to-[#E7A28C]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.smile} alt="" className="absolute inset-x-0 top-10 w-full scale-125" />
                <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/80 via-black/40 to-transparent" />
                <p className="absolute inset-x-6 bottom-36 text-center font-display text-2xl font-semibold leading-tight text-white">&ldquo;I finally smile in photos again.&rdquo;</p>
                <div className="absolute bottom-14 left-4 rounded-xl bg-white/95 py-2 pl-4 pr-5">
                  <span aria-hidden className="absolute bottom-2 left-1.5 top-2 w-1 rounded bg-gum" />
                  <p className="text-sm font-semibold">Emma</p>
                  <p className="text-xs text-stone-600">Composite bonding</p>
                </div>
                <p className="absolute inset-x-0 bottom-0 bg-black/70 px-3 py-2 text-center text-[9px] leading-snug text-white">{s.disclosure}</p>
              </div>
            </PhoneFrame>
            <figcaption className="mt-5 text-center text-sm text-stone-500">Illustration of a testimonial layout. Example practice and patient.</figcaption>
          </figure>
          <div>
            <h2 className="font-display text-5xl font-semibold leading-[1.02] sm:text-6xl">From phone video to testimonial in minutes.</h2>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-stone-600">
              Drop in the clip your patient recorded in the surgery. Arc frames it for Reels, Stories or the waiting-room screen, trims it to the best moment, adds their name, their words and your closing card, and keeps the disclosure on screen.
            </p>
            <ul className="mt-8 space-y-3 border-l-2 border-gum pl-5 text-stone-700">
              <li>Edited on your computer. Patient footage is never uploaded.</li>
              <li>Only exports when the patient&apos;s consent covers it.</li>
              <li>Lighting only. Faces and teeth are never retouched.</li>
            </ul>
          </div>
        </div>
      </section>

      {/* Everywhere patients look. */}
      <section className="bg-ink py-24 text-white lg:py-32">
        <div className="mx-auto max-w-7xl px-6">
          <h2 className="max-w-3xl font-display text-5xl font-semibold leading-[1.02] sm:text-6xl">One idea. Every place patients look.</h2>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-white/70">Instagram and TikTok, Google, your newsletter, the reception desk and the screen in the waiting room. Each piece is designed for where it lives.</p>
          <div className="mt-16 grid items-end gap-12 lg:grid-cols-[1.4fr_1fr]">
            <figure>
              <TvFrame className="w-full">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={s.tv} alt="Waiting-room screen slide about dental implants with a QR code" className="h-full w-full object-cover" />
              </TvFrame>
              <figcaption className="mt-4 text-sm text-white/60">Waiting-room screen, with a QR code to book.</figcaption>
            </figure>
            <figure className="mx-auto w-full max-w-xs">
              <PaperFrame className="rotate-[-3deg]" label="A5">
                <div className="flex h-full flex-col">
                  <div className="bg-[#1E3A5F] px-4 pb-5 pt-6 text-white">
                    <p className="text-[15px] font-semibold leading-tight">{s.leaflet.title}</p>
                  </div>
                  <div className="flex-1 space-y-2 px-4 py-3">
                    {s.leaflet.sections.slice(0, 3).map((sec) => (
                      <div key={sec.heading}>
                        <p className="text-[8px] font-bold text-[#1E3A5F]">{sec.heading}</p>
                        <p className="line-clamp-3 text-[7px] leading-snug text-stone-600">{sec.body}</p>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-end justify-between bg-[#1E3A5F] px-4 py-2">
                    <p className="max-w-[70%] text-[6px] leading-tight text-white/90">{s.disclosure}</p>
                    <span className="h-8 w-8 rounded bg-white p-0.5" dangerouslySetInnerHTML={{ __html: s.qr }} />
                  </div>
                </div>
              </PaperFrame>
              <figcaption className="mt-6 text-center text-sm text-white/60">Print-ready reception leaflet.</figcaption>
            </figure>
          </div>
        </div>
      </section>

      {/* Invitation */}
      <section id="invite" className="py-24 lg:py-32">
        <div className="mx-auto grid max-w-6xl gap-12 px-6 lg:grid-cols-2">
          <div>
            <h2 className="font-display text-5xl font-semibold leading-[1.02] sm:text-6xl">Be one of the first practices on Arc.</h2>
            <p className="mt-6 text-lg leading-relaxed text-stone-600">We&apos;re working closely with a small group of UK practices. Tell us about yours and we&apos;ll be in touch if there&apos;s a place.</p>
          </div>
          <div className="rounded-[2rem] bg-ink p-6 sm:p-8">
            <PilotForm />
          </div>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-10 text-sm text-stone-500">
          <p>© {new Date().getFullYear()} Arc. Examples use illustrations and a fictional practice.</p>
          <Link href="/login" className="font-medium text-stone-700 hover:text-ink">
            Sign in
          </Link>
        </div>
      </footer>
    </div>
  );
}
