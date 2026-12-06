import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";
import { integrationStatuses, supabaseSecretConfigured } from "@/lib/integrations";

const NAV = [
  { href: "/admin", label: "Practices" },
  { href: "/admin/knowledge", label: "Knowledge base" },
  { href: "/admin/knowledge/search", label: "Test retrieval" },
  { href: "/admin/integrations", label: "Integrations" },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSuperAdmin();
  const statuses = integrationStatuses();
  const sandboxCount = statuses.filter((s) => !s.live && !s.required).length;

  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-8">
            <Link href="/admin" className="font-semibold text-brand">
              Chairside Studio · Super-Admin
            </Link>
            <nav className="flex gap-5 text-sm text-stone-700">
              {NAV.map((n) => (
                <Link key={n.href} href={n.href} className="hover:text-brand">
                  {n.label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-4 text-sm text-stone-600">
            <span>{user.email}</span>
            <form action="/auth/signout" method="post">
              <button className="rounded-md border border-stone-300 px-3 py-1 hover:bg-stone-100">Sign out</button>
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
      <main className="mx-auto max-w-6xl px-6 py-8">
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
