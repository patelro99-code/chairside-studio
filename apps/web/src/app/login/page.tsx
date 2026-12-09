import { redirect } from "next/navigation";
import { Logo } from "@/components/ui";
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
    <main className="flex min-h-screen flex-col bg-surface px-6">
      <div className="py-6">
        <Logo />
      </div>
      <div className="flex flex-1 items-center justify-center pb-24">
        <div className="w-full max-w-sm">
          <h1 className="text-3xl font-semibold tracking-tight">Welcome back</h1>
          <p className="mt-1.5 text-stone-500">Sign in to your studio.</p>
          <LoginForm next={safeNextPath(next, "")} />
          <p className="mt-10 text-xs text-stone-400">Invite-only clinical pilot · UK</p>
        </div>
      </div>
    </main>
  );
}
