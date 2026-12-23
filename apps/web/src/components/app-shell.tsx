import Link from "next/link";
import { getSessionUser } from "@/lib/auth";
import { workspaceFlags } from "@/lib/billing";
import { loadDrawerState } from "@/lib/drawer";
import { requirePractice } from "@/lib/practice";
import { SettingsDrawer } from "./settings-drawer";
import { SkipLink } from "./skip-link";
import { buttonClass, Logo } from "./ui";

/** The main menu: beside the logo on wide screens, in its own row on phones and when zoomed in. */
export const studioLinks = (practiceId: string): Array<[label: string, href: string]> => [
  ["Create & review", `/studio/${practiceId}`],
  ["Video studio", `/studio/${practiceId}/video`],
  ["Photos", `/studio/${practiceId}/photos`],
  ["Enquiries", `/studio/${practiceId}/enquiries`],
];

/**
 * The one shell for every practice screen: logo + practice on the left,
 * Settings and account on the right. Navigation lives in the Settings drawer.
 */
export async function AppShell({ practiceId, children, legacy = false }: { practiceId: string; children: React.ReactNode; legacy?: boolean }) {
  const { practice, role, userId } = await requirePractice(practiceId);
  const [user, flags, drawer] = await Promise.all([getSessionUser(), workspaceFlags(practice.id), loadDrawerState(practice.id, role, userId)]);
  const locked = flags.access !== "full" && role !== "super_admin";
  const initial = (user?.email ?? "?").charAt(0).toUpperCase();
  const links = studioLinks(practice.id);

  return (
    <div className={`min-h-screen bg-surface ${legacy ? "legacy" : ""}`}>
      <SkipLink />
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex min-h-[4.5rem] max-w-[1120px] items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="flex min-w-0 items-center gap-6">
            <Logo href={`/studio/${practice.id}`} subtitle={practice.name} />
            <nav aria-label="Studio" className="hidden items-center gap-1 border-l border-line pl-6 text-[13px] md:flex">
              {links.map(([label, href]) => (
                <Link key={href} href={href} className="rounded-full px-3 py-1.5 text-slate hover:bg-parchment hover:text-ink">
                  {label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <SettingsDrawer s={drawer} />
            <details className="relative">
              <summary aria-label="Account" className="grid h-9 w-9 cursor-pointer list-none place-items-center rounded-full bg-enamel text-sm font-semibold ring-1 ring-line hover:ring-ink/30 [&::-webkit-details-marker]:hidden">
                {initial}
              </summary>
              <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-enamel p-1.5 text-sm shadow-[0_24px_48px_-24px_rgba(27,37,51,0.35)] ring-1 ring-line">
                <p className="truncate px-3 py-2 text-xs text-slate">{user?.email}</p>
                {role === "super_admin" && (
                  <Link href="/admin" className="block rounded-xl px-3 py-2 hover:bg-parchment">
                    Super-Admin console
                  </Link>
                )}
                <Link href="/account/password" className="block rounded-xl px-3 py-2 hover:bg-parchment">
                  Change password
                </Link>
                <form action="/auth/signout" method="post">
                  <button className="w-full rounded-xl px-3 py-2 text-left hover:bg-parchment">Sign out</button>
                </form>
              </div>
            </details>
          </div>
        </div>
      </header>
      {/* Outside the sticky header, so it scrolls away and leaves room to read when zoomed in. One row: it scrolls sideways if the text is large. */}
      <nav aria-label="Studio" className="flex scroll-px-2 overflow-x-auto border-b border-line px-2 py-1 text-[0.8125rem] sm:px-4 md:hidden">
        {links.map(([label, href]) => (
          <Link key={href} href={href} className="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-2 text-slate hover:bg-parchment hover:text-ink">
            {label}
          </Link>
        ))}
      </nav>
      <div id="main" tabIndex={-1}>
      {!locked && flags.billing_state === "trial_active" && flags.trial_ends_at && (
        <p className="border-b border-line bg-parchment px-6 py-2 text-center text-[13px] text-slate">
          Your free month runs until {new Date(flags.trial_ends_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Europe/London" })}. No card needed.
        </p>
      )}
      {locked ? (
        <main className="mx-auto max-w-lg px-6 py-28 text-center">
          <h1 className="font-display text-4xl font-light">{flags.access === "paywall" ? "Your free period has finished" : "This workspace is closed"}</h1>
          <p className="mt-3 text-slate">{flags.access === "paywall" ? "Thank you for trying Arc. Everything you've made is safe." : "Contact us if you'd like to reopen it."}</p>
          {flags.access === "paywall" && (
            <Link href={`/app/${practice.id}/billing`} className={buttonClass("primary", "lg", "mt-8")}>
              See how to continue
            </Link>
          )}
        </main>
      ) : legacy ? (
        <main className="mx-auto max-w-[1120px] px-6 pb-24 pt-6">
          <Link href={`/studio/${practice.id}`} className="mb-6 inline-flex items-center gap-1 text-sm text-slate hover:text-ink">
            Back to Studio
          </Link>
          {children}
        </main>
      ) : (
        children
      )}
      </div>
    </div>
  );
}
