import Link from "next/link";
import { workspaceFlags } from "@/lib/billing";
import { requirePractice } from "@/lib/practice";

export default async function StudioLayout({ children, params }: { children: React.ReactNode; params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { practice, role } = await requirePractice(practiceId);
  const flags = await workspaceFlags(practice.id);
  const locked = flags.access !== "full" && role !== "super_admin";

  return (
    <div className="min-h-screen bg-[radial-gradient(ellipse_at_top_left,_#e0f2fe,_transparent_55%),radial-gradient(ellipse_at_bottom_right,_#fce7f3,_transparent_55%)] bg-stone-50">
      <header className="mx-auto flex max-w-7xl items-center justify-between px-6 py-5">
        <Link href={`/studio/${practice.id}`} className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-teal-500 to-sky-600 text-lg text-white shadow-lg shadow-sky-500/30" aria-hidden>
            ✦
          </span>
          <span className="leading-tight">
            <span className="block text-sm font-bold text-stone-900">{practice.name}</span>
            <span className="block text-[11px] text-stone-500">Chairside Studio</span>
          </span>
        </Link>
        {role === "super_admin" && (
          <Link href="/admin" className="rounded-full bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white">
            Super-Admin
          </Link>
        )}
        <div id="studio-header-slot" />
      </header>
      {locked ? (
        <main className="mx-auto max-w-lg px-6 py-24 text-center">
          <h1 className="text-3xl font-bold">{flags.access === "paywall" ? "Your pilot has finished" : "This workspace is closed"}</h1>
          <p className="mt-3 text-stone-600">{flags.access === "paywall" ? "Thanks for piloting Chairside Studio. Everything you've made is safe." : "Contact us if you'd like to reopen it."}</p>
          {flags.access === "paywall" && (
            <Link href={`/app/${practice.id}/billing`} className="mt-6 inline-block rounded-full bg-gradient-to-r from-teal-600 to-sky-600 px-6 py-3 font-semibold text-white">
              See how to continue
            </Link>
          )}
        </main>
      ) : (
        children
      )}
    </div>
  );
}
