import Link from "next/link";
import { EmailFrame, InstagramChrome, PaperFrame, PhoneFrame, TvFrame } from "@/components/mockups";
import { HomeCarousel } from "@/components/home-carousel";
import { getSessionUser } from "@/lib/auth";
import { homeFor } from "@/lib/routes";
import { showcase } from "@/lib/showcase";
import { PilotForm } from "./pilot-form";

export const metadata = {
  title: "Chairside Studio · Beautiful, compliant dental content in one sentence",
  description: "Turn one sentence into on-brand, evidence-based posts, Reels, waiting-room TV and print for your dental practice. Invite-only clinical pilot.",
  robots: { index: true, follow: true },
};

export default async function Home() {
  const [user, s] = await Promise.all([getSessionUser(), showcase()]);

  return (
    <div className="overflow-x-hidden bg-[#FBFAF7] text-stone-900">
      {/* Nav */}
      <header className="sticky top-0 z-40 border-b border-white/40 bg-white/70 backdrop-blur-xl">
        <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-teal-500 via-sky-500 to-fuchsia-500 text-white shadow-lg" aria-hidden>
              ✦
            </span>
            <span className="text-lg font-bold tracking-tight">Chairside Studio</span>
          </Link>
          <div className="flex items-center gap-3">
            <a href="#pilot" className="hidden rounded-full px-4 py-2 text-sm font-semibold text-stone-700 hover:text-stone-950 sm:block">
              Invite-only clinical pilot
            </a>
            <Link href={user ? homeFor(user) : "/login"} className="rounded-full bg-stone-900 px-5 py-2.5 text-sm font-semibold text-white shadow-md transition hover:bg-stone-700">
              {user ? "Open Studio" : "Sign In"}
            </Link>
          </div>
        </nav>
      </header>

      {/* Hero */}
      <section className="relative">
        <div className="pointer-events-none absolute -left-40 -top-20 h-[32rem] w-[32rem] rounded-full bg-teal-300/40 blur-3xl" />
        <div className="pointer-events-none absolute -right-40 top-10 h-[34rem] w-[34rem] rounded-full bg-fuchsia-300/40 blur-3xl" />
        <div className="pointer-events-none absolute bottom-0 left-1/3 h-[24rem] w-[24rem] rounded-full bg-amber-200/50 blur-3xl" />
        <div className="relative mx-auto grid max-w-7xl gap-14 px-6 pb-20 pt-16 lg:grid-cols-[1.05fr_1fr] lg:pt-24">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-white/80 px-4 py-1.5 text-sm font-semibold text-teal-800 shadow-sm ring-1 ring-teal-100">
              <span className="h-2 w-2 rounded-full bg-emerald-500" /> Invite-only clinical pilot · UK
            </p>
            <h1 className="mt-6 text-5xl font-extrabold leading-[1.05] tracking-tight sm:text-6xl">
              One sentence in.
              <span className="block bg-gradient-to-r from-teal-600 via-sky-600 to-fuchsia-600 bg-clip-text text-transparent">A week of beautiful patient content out.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-stone-600">
              Chairside Studio turns your clinical photos and a single request into on-brand Instagram carousels, Reels, waiting-room TV slides, leaflets and newsletters. Evidence-based, GDC- and ASA-aware, and ready to post.
            </p>
            <div className="mt-8 rounded-3xl bg-gradient-to-r from-teal-400 via-sky-400 to-fuchsia-400 p-[2px] shadow-xl shadow-sky-500/10">
              <div className="rounded-[22px] bg-white px-5 py-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-stone-400">Try saying</p>
                <p className="mt-1 text-lg font-medium text-stone-800">“Create an Instagram carousel, a waiting-room TV slide and an A5 reception flyer explaining dental implants using my latest implant photos.”</p>
              </div>
            </div>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href="#pilot" className="rounded-full bg-gradient-to-r from-teal-600 to-sky-600 px-7 py-3.5 font-semibold text-white shadow-lg shadow-sky-600/25 transition hover:brightness-110">
                Join the invite-only pilot
              </a>
              <Link href="/login" className="rounded-full bg-white px-7 py-3.5 font-semibold text-stone-800 shadow-sm ring-1 ring-stone-200 hover:ring-stone-400">
                Sign In
              </Link>
            </div>
          </div>

          {/* Instagram carousel + story */}
          <div className="relative mx-auto flex w-full max-w-xl items-end justify-center gap-5">
            <PhoneFrame className="w-[58%] -rotate-3">
              <InstagramChrome name="harboursmile" caption="A brighter, more even smile, planned around your natural teeth. Swipe to learn more.">
                <HomeCarousel slides={s.carousel} alt="Before and after composite bonding carousel" />
              </InstagramChrome>
            </PhoneFrame>
            <PhoneFrame className="mb-10 w-[40%] rotate-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.story} alt="Gum health story" className="aspect-[9/16] w-full object-cover" />
            </PhoneFrame>
          </div>
        </div>
      </section>

      {/* What you get */}
      <section className="mx-auto max-w-7xl px-6 py-20">
        <h2 className="text-center text-4xl font-bold tracking-tight">Everything your practice needs to say, beautifully designed.</h2>
        <p className="mx-auto mt-3 max-w-2xl text-center text-lg text-stone-600">Every asset below was rendered by Chairside Studio&apos;s design engine, in four styles that adapt to your brand colours.</p>

        <div className="mt-16 grid items-center gap-14 lg:grid-cols-2">
          <TvFrame className="mx-auto w-full max-w-2xl">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={s.tv} alt="Waiting-room TV slide about dental implants with a QR code" className="h-full w-full object-cover" />
          </TvFrame>
          <div>
            <p className="text-sm font-bold uppercase tracking-widest text-indigo-600">Waiting-room TV</p>
            <h3 className="mt-2 text-3xl font-bold">Turn waiting time into understanding.</h3>
            <p className="mt-3 text-lg text-stone-600">16:9 slides and looping videos for the reception screen, each with a scannable QR code that tracks interest without cookies.</p>
          </div>
        </div>

        <div className="mt-24 grid items-center gap-14 lg:grid-cols-2">
          <div className="order-2 lg:order-1">
            <p className="text-sm font-bold uppercase tracking-widest text-amber-600">Print &amp; email</p>
            <h3 className="mt-2 text-3xl font-bold">Leaflets and newsletters, ready for reception.</h3>
            <p className="mt-3 text-lg text-stone-600">Print-ready A5, A4 and US Letter PDFs with bleed, plus email-ready newsletter blocks, all carrying the right GDC disclosures.</p>
          </div>
          <div className="order-1 grid grid-cols-[0.8fr_1fr] items-center gap-6 lg:order-2">
            <PaperFrame className="rotate-[-4deg]" label="A5">
              <div className="flex h-full flex-col">
                <div className="relative bg-gradient-to-br from-[#1E3A5F] to-[#0B1B2D] px-4 pb-5 pt-6 text-white">
                  <span className="absolute right-3 top-3 h-10 w-10 rounded-full border border-[#C9A66B]/60" />
                  <p className="text-[8px] font-bold uppercase tracking-[0.25em] text-[#E2C79A]">Patient guide</p>
                  <p className="mt-1 text-[15px] font-semibold leading-tight">{s.leaflet.title}</p>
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
            <EmailFrame subject="Thinking about whitening this spring?" from="Harbour Smile Studio">
              <iframe srcDoc={s.newsletter} title="Newsletter preview" className="pointer-events-none h-80 w-full" sandbox="" />
            </EmailFrame>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="bg-stone-900 py-24 text-white">
        <div className="mx-auto max-w-7xl px-6">
          <h2 className="text-4xl font-bold tracking-tight">Calm for busy clinicians.</h2>
          <div className="mt-12 grid gap-6 md:grid-cols-3">
            {[
              ["📸", "Your photos, automatically", "Connect Dropbox, Google Drive or OneDrive once. New clinical photos are imported, stripped of location and camera data, tagged by treatment, and checked for faces before anything is used."],
              ["💬", "One sentence, many assets", "Ask for a carousel, a TV slide and a flyer in plain English. Your Brand Kit, tone and colours are applied for you, with one-tap tweaks like “make it warmer”."],
              ["🛡️", "Compliance in the background", "GDC and ASA guardrails run silently: no guarantees, no superlatives, correct titles and disclosures. You only hear about genuine issues."],
            ].map(([i, t, d]) => (
              <div key={t} className="rounded-3xl bg-white/5 p-7 ring-1 ring-white/10">
                <p className="text-3xl" aria-hidden>
                  {i}
                </p>
                <h3 className="mt-4 text-xl font-semibold">{t}</h3>
                <p className="mt-2 leading-relaxed text-white/70">{d}</p>
              </div>
            ))}
          </div>
          <div className="mt-14 flex flex-wrap items-center gap-6">
            <PhoneFrame className="w-52">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.warmPost} alt="Warm family style post" className="aspect-[4/5] w-full object-cover" />
            </PhoneFrame>
            <p className="max-w-md text-lg text-white/80">Four design aesthetics: <strong className="text-white">Modern Editorial, Vibrant Clinic, Warm Family and Luxury Minimalist</strong>, each re-coloured from your own brand.</p>
          </div>
        </div>
      </section>

      {/* Pilot */}
      <section id="pilot" className="relative overflow-hidden bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 py-24 text-white">
        <div className="pointer-events-none absolute -right-20 -top-20 h-96 w-96 rounded-full bg-white/10 blur-2xl" />
        <div className="relative mx-auto grid max-w-6xl gap-12 px-6 lg:grid-cols-2">
          <div>
            <p className="text-sm font-bold uppercase tracking-widest text-white/80">Invite-only clinical pilot</p>
            <h2 className="mt-3 text-4xl font-bold leading-tight">We&apos;re working closely with a small group of UK practices.</h2>
            <p className="mt-4 text-lg text-white/85">Tell us about your practice and we&apos;ll be in touch if there&apos;s a place. Already invited? Sign in to open your studio.</p>
            <Link href="/login" className="mt-6 inline-block rounded-full bg-white/15 px-6 py-3 font-semibold ring-1 ring-white/40 hover:bg-white/25">
              Sign In →
            </Link>
          </div>
          <PilotForm />
        </div>
      </section>

      <footer className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-10 text-sm text-stone-500">
        <p>© {new Date().getFullYear()} Chairside Studio. Example designs use illustrations and a fictional practice.</p>
        <Link href="/login" className="font-semibold text-stone-700 hover:text-stone-950">
          Sign In
        </Link>
      </footer>
    </div>
  );
}
