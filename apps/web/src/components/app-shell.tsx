import Link from "next/link";
import { getSessionUser } from "@/lib/auth";
import { workspaceFlags } from "@/lib/billing";
import { loadDrawerState } from "@/lib/drawer";
import { requirePractice } from "@/lib/practice";
import { SettingsDrawer } from "./settings-drawer";
import { buttonClass, Logo } from "./ui";

/**
 * The one shell for every practice screen: logo + practice on the left,
 * Settings and account on the right. Navigation lives in the Settings drawer.
 */
export async function AppShell({ practiceId, children, legacy = false }: { practiceId: string; children: React.ReactNode; legacy?: boolean }) {
  const { practice, role, userId } = await requirePractice(practiceId);
  const [user, flags, drawer] = await Promise.all([getSessionUser(), workspaceFlags(practice.id), loadDrawerState(practice.id, role, userId)]);
  const locked = flags.access !== "full" && role !== "super_admin";
  const initial = (user?.email ?? "?").charAt(0).toUpperCase();

  return (
    <div className={`min-h-screen bg-surface ${legacy ? "legacy" : ""}`}>
      <header className="sticky top-0 z-30 border-b border-transparent bg-surface/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6">
          <div className="flex items-center gap-6">
            <Logo href={`/studio/${practice.id}`} subtitle={practice.name} />
            <nav aria-label="Studio" className="hidden items-center gap-1 text-sm md:flex">
              <Link href={`/studio/${practice.id}`} className="rounded-full px-3 py-1.5 text-stone-600 hover:bg-white hover:text-ink">
                Create & review
              </Link>
              <Link href={`/studio/${practice.id}/video`} className="rounded-full px-3 py-1.5 text-stone-600 hover:bg-white hover:text-ink">
                Video studio
              </Link>
              <Link href={`/studio/${practice.id}/photos`} className="rounded-full px-3 py-1.5 text-stone-600 hover:bg-white hover:text-ink">
                Photos
              </Link>
            </nav>
          </div>
          <div className="flex items-center gap-2">
            {flags.pro && <span className="hidden rounded-full bg-ink px-2.5 py-1 text-[11px] font-semibold text-white sm:inline">Studio Pro</span>}
            <SettingsDrawer s={drawer} />
            <details className="relative">
              <summary aria-label="Account" className="grid h-9 w-9 cursor-pointer list-none place-items-center rounded-full bg-white text-sm font-semibold ring-1 ring-line hover:ring-stone-300 [&::-webkit-details-marker]:hidden">
                {initial}
              </summary>
              <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-white p-1.5 text-sm shadow-xl ring-1 ring-line">
                <p className="truncate px-3 py-2 text-xs text-stone-500">{user?.email}</p>
                {role === "super_admin" && (
                  <Link href="/admin" className="block rounded-xl px-3 py-2 hover:bg-stone-50">
                    Super-Admin console
                  </Link>
                )}
                <Link href="/account/password" className="block rounded-xl px-3 py-2 hover:bg-stone-50">
                  Change password
                </Link>
                <form action="/auth/signout" method="post">
                  <button className="w-full rounded-xl px-3 py-2 text-left hover:bg-stone-50">Sign out</button>
                </form>
              </div>
            </details>
          </div>
        </div>
      </header>
      {locked ? (
        <main className="mx-auto max-w-lg px-6 py-28 text-center">
          <h1 className="text-3xl font-semibold">{flags.access === "paywall" ? "Your pilot has finished" : "This workspace is closed"}</h1>
          <p className="mt-3 text-stone-500">{flags.access === "paywall" ? "Thank you for piloting Arc. Everything you've made is safe." : "Contact us if you'd like to reopen it."}</p>
          {flags.access === "paywall" && (
            <Link href={`/app/${practice.id}/billing`} className={buttonClass("primary", "lg", "mt-8")}>
              See how to continue
            </Link>
          )}
        </main>
      ) : legacy ? (
        <main className="mx-auto max-w-5xl px-6 pb-24 pt-6">
          <Link href={`/studio/${practice.id}`} className="mb-6 inline-flex items-center gap-1 text-sm text-stone-500 hover:text-ink">
            Back to Studio
          </Link>
          {children}
        </main>
      ) : (
        children
      )}
    </div>
  );
}
