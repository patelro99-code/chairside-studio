import Link from "next/link";
import { getSessionUser } from "@/lib/auth";
import { requirePractice, ROLE_LABEL } from "@/lib/practice";

export default async function PracticeLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ practiceId: string }>;
}) {
  const { practiceId } = await params;
  const { practice, role } = await requirePractice(practiceId);
  const user = await getSessionUser();
  const base = `/app/${practice.id}`;
  const nav = [
    { href: base, label: "Overview" },
    { href: `${base}/create`, label: "Create" },
    { href: `${base}/content`, label: "Content" },
    { href: `${base}/media`, label: "Photos" },
    { href: `${base}/brand`, label: "Brand kit" },
    { href: `${base}/clinicians`, label: "Clinicians" },
    { href: `${base}/team`, label: "Team", show: role === "owner" || role === "super_admin" },
  ].filter((n) => n.show !== false);

  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-8">
            <Link href={base} className="font-semibold text-brand">
              {practice.name}
            </Link>
            <nav className="flex gap-5 text-sm text-stone-700">
              {nav.map((n) => (
                <Link key={n.href} href={n.href} className="hover:text-brand">
                  {n.label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-4 text-sm text-stone-600">
            <span>
              {user?.email} · {role === "super_admin" ? "Super-Admin" : ROLE_LABEL[role]}
            </span>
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
