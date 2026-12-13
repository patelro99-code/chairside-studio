import Link from "next/link";
import { Logo } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth";
import { integrationStatuses, supabaseSecretConfigured } from "@/lib/integrations";

const NAV = [
  { href: "/admin", label: "Practices" },
  { href: "/admin/storage", label: "Storage" },
  { href: "/admin/requests", label: "Edit requests" },
  { href: "/admin/knowledge", label: "Knowledge base" },
  { href: "/admin/knowledge/search", label: "Test retrieval" },
  { href: "/admin/integrations", label: "Automations & keys" },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSuperAdmin();
  const statuses = integrationStatuses();
  const sandboxCount = statuses.filter((s) => !s.live && !s.required).length;

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-8">
            <Logo href="/admin" subtitle="Founder" />
            <nav className="hidden gap-5 text-sm text-stone-600 md:flex">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className="hover:text-ink">
                  {n.label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-4 text-sm text-stone-500">
            <span className="hidden sm:inline">{user.email}</span>
            <form action="/auth/signout" method="post">
              <button className="rounded-full px-3 py-1.5 text-stone-600 hover:bg-stone-100 hover:text-ink">Sign out</button>
            </form>
          </div>
        </div>
        {sandboxCount > 0 && supabaseSecretConfigured() && (
          <div className="border-t border-amber-200 bg-amber-50 px-6 py-2 text-center text-xs text-amber-900">
            {sandboxCount} integration{sandboxCount === 1 ? "" : "s"} running in sandbox mode.{" "}
            <Link href="/admin/integrations" className="underline">
              See which
            </Link>
          </div>
        )}
      </header>
      <main className="legacy mx-auto max-w-6xl px-6 py-10">
        {supabaseSecretConfigured() ? (
          children
        ) : (
          <div className="rounded-lg border border-red-200 bg-red-50 p-6">
            <h1 className="text-lg font-semibold text-red-900">One setting needed</h1>
            <p className="mt-2 text-sm text-red-900">
              Add <code className="rounded bg-white px-1">SUPABASE_SECRET_KEY</code> in Vercel → Project → Settings →
              Environment Variables (copy the <strong>secret</strong> key from Supabase → Project Settings → API Keys),
              then redeploy. Everything else can stay in sandbox mode.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
