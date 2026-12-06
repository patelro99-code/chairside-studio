import Link from "next/link";
import { requireSuperAdmin } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireSuperAdmin();

  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-8">
            <Link href="/admin" className="font-semibold text-brand">
              Chairside Studio · Super-Admin
            </Link>
            <nav className="flex gap-5 text-sm text-stone-700">
              <Link href="/admin" className="hover:text-brand">
                Practices
              </Link>
              <Link href="/admin/knowledge" className="hover:text-brand">
                Knowledge base
              </Link>
              <Link href="/admin/knowledge/search" className="hover:text-brand">
                Test retrieval
              </Link>
            </nav>
          </div>
          <div className="flex items-center gap-4 text-sm text-stone-600">
            <span>{user.email}</span>
            <form action="/auth/signout" method="post">
              <button className="rounded-md border border-stone-300 px-3 py-1 hover:bg-stone-100">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">{children}</main>
    </div>
  );
}
