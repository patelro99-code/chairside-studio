import { redirect } from "next/navigation";
import { ArcMark, Logo } from "@/components/ui";
import { safeNextPath } from "@/lib/app-url";
import { getSessionUser } from "@/lib/auth";
import { homeFor } from "@/lib/routes";
import { LoginForm } from "./form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · Arc" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const user = await getSessionUser();
  if (user) redirect(safeNextPath(next, homeFor(user)));
  return (
    <main id="main" tabIndex={-1} className="grid min-h-screen bg-surface lg:grid-cols-[1fr_1.05fr]">
      {/* The private-portal side: calm, navy, one statement. */}
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-ink p-12 text-surface lg:flex">
        <div className="flex items-center gap-3">
          <ArcMark className="h-8 w-8 [&_circle]:stroke-accent [&_path]:stroke-surface" />
          <span className="font-display text-[22px]">Arc</span>
        </div>
        <div className="max-w-md">
          <p className="label text-accent">Private studio</p>
          <p className="mt-6 font-display text-[2.6rem] font-light leading-[1.08]">
            Your practice&rsquo;s work, presented with the <em className="font-normal italic text-accent">same care</em> you gave it.
          </p>
          <ul className="mt-10 space-y-3 border-t border-white/10 pt-6 text-sm text-surface/70">
            <li>Patient data stored in London</li>
            <li>Before and after photos never retouched</li>
            <li>Clinical content needs the owner&rsquo;s or a clinician&rsquo;s approval</li>
          </ul>
        </div>
        <svg aria-hidden width="544" height="272" viewBox="0 0 600 300" className="pointer-events-none absolute -bottom-24 -right-24 h-auto w-[34rem] opacity-30">
          <path d="M20 40 C 180 290, 420 290, 580 40" fill="none" stroke="var(--color-accent)" strokeWidth="1.2" />
        </svg>
        <p className="text-xs text-surface/70">By invitation. UK practices only.</p>
      </aside>

      <section className="flex flex-col px-6 sm:px-12">
        <div className="py-6 lg:hidden">
          <Logo />
        </div>
        <div className="flex flex-1 items-center justify-center pb-20 lg:pb-0">
          <div className="w-full max-w-[22rem]">
            <p className="label">Sign in</p>
            <h1 className="mt-4 font-display text-[2.6rem] font-light leading-none">Welcome back.</h1>
            <p className="mt-3 text-[15px] text-slate">Enter your studio with the email your practice invited.</p>
            <LoginForm next={safeNextPath(next, "")} />
          </div>
        </div>
      </section>
    </main>
  );
}
