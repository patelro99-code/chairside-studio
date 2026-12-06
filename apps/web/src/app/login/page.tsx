import Link from "next/link";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/app-url";
import { getSessionUser } from "@/lib/auth";
import { homeFor } from "@/lib/routes";
import { LoginForm } from "./form";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const user = await getSessionUser();
  if (user) redirect(safeNextPath(next, homeFor(user)));
  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="relative hidden overflow-hidden bg-gradient-to-br from-teal-700 via-cyan-700 to-indigo-800 p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-white/10 blur-2xl" />
        <div className="absolute -bottom-32 left-10 h-96 w-96 rounded-full bg-amber-300/20 blur-3xl" />
        <Link href="/" className="relative text-lg font-bold tracking-tight">Chairside Studio</Link>
        <div className="relative max-w-md">
          <p className="text-4xl font-bold leading-tight">One sentence in. A week of beautiful, compliant content out.</p>
          <p className="mt-4 text-white/80">Posts, Reels, waiting-room TV and print, all in your practice&apos;s brand.</p>
        </div>
        <p className="relative text-xs text-white/60">Invite-only clinical pilot · UK</p>
      </section>
      <section className="flex items-center justify-center bg-stone-50 px-6">
        <div className="w-full max-w-sm">
          <Link href="/" className="text-sm font-semibold text-teal-700 lg:hidden">← Chairside Studio</Link>
          <h1 className="mt-4 text-3xl font-bold tracking-tight text-stone-900">Welcome back</h1>
          <p className="mt-1 text-stone-600">Sign in to your studio.</p>
          <LoginForm next={safeNextPath(next, "")} />
        </div>
      </section>
    </main>
  );
}
