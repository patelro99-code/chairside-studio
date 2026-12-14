import Link from "next/link";
import { Logo } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth";
import { integrationStatuses, supabaseSecretConfigured } from "@/lib/integrations";
import { AdminNav } from "./admin-nav";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSuperAdmin();
  const statuses = integrationStatuses();
  const sandboxCount = statuses.filter((s) => !s.live && !s.required).length;

  return (
    <div className="min-h-screen bg-surface">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-[4.5rem] max-w-[1240px] items-center justify-between px-6">
          <Logo href="/admin" subtitle="Master Console" />
          <div className="flex items-center gap-3 text-[13px] text-slate">
            <span className="hidden sm:inline">{user.email}</span>
            <form action="/auth/signout" method="post">
              <button className="rounded-full px-3.5 py-1.5 ring-1 ring-ink/15 hover:text-ink hover:ring-ink/35">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1240px] grid-cols-1 gap-8 px-6 py-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <aside className="min-w-0 lg:sticky lg:top-24 lg:self-start">
          <AdminNav alerts={{}} />
          {sandboxCount > 0 && supabaseSecretConfigured() && (
            <Link href="/admin/integrations" className="mt-6 hidden rounded-xl border border-warn/25 bg-warn-soft px-3 py-2.5 text-[12px] leading-snug text-warn lg:block">
              {sandboxCount} integration{sandboxCount === 1 ? "" : "s"} waiting on keys. See which.
            </Link>
          )}
        </aside>
        <main className="legacy min-w-0">
          {supabaseSecretConfigured() ? (
            children
          ) : (
            <div className="rounded-2xl border border-bad/25 bg-bad-soft p-6">
              <h1 className="text-lg font-semibold text-bad">One setting needed</h1>
              <p className="mt-2 text-sm text-ink">
                Add <code className="rounded bg-enamel px-1">SUPABASE_SECRET_KEY</code> in Vercel → Project → Settings → Environment Variables (copy the <strong>secret</strong> key from Supabase → Project
                Settings → API Keys), then redeploy. Everything else can stay in sandbox mode.
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
