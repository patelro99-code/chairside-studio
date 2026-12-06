import Link from "next/link";
import { headers } from "next/headers";
import { getSessionUser } from "@/lib/auth";
import { workspaceFlags } from "@/lib/billing";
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
  const flags = await workspaceFlags(practice.id);
  const path = (await headers()).get("x-pathname") ?? "";
  const locked = flags.access !== "full" && role !== "super_admin" && !path.startsWith(`${base}/billing`);
  const nav = [
    { href: `${base}/create`, label: "Advanced create" },
    { href: `${base}/content`, label: "Content" },
    { href: `${base}/media`, label: "Photos" },
    { href: `${base}/schedule`, label: "Schedule" },
    { href: `${base}/analytics`, label: "Analytics" },
    { href: `${base}/brand`, label: "Brand kit" },
    { href: `${base}/clinicians`, label: "Clinicians" },
    { href: `${base}/team`, label: "Team", show: role === "owner" || role === "super_admin" },
    { href: `${base}/billing`, label: "Billing", show: flags.show_billing },
  ].filter((n) => n.show !== false);

  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-8">
            <Link href={`/studio/${practice.id}`} className="rounded-full bg-gradient-to-r from-teal-600 to-sky-600 px-3 py-1 text-sm font-semibold text-white">← Studio</Link>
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
      <main className="mx-auto max-w-6xl px-6 py-8">
        {locked ? (
          <div className="mx-auto max-w-lg space-y-4 py-16 text-center">
            <h1 className="text-2xl font-semibold">{flags.access === "paywall" ? "Your pilot has finished" : "This workspace is closed"}</h1>
            <p className="text-stone-600">
              {flags.access === "paywall"
                ? "Thanks for piloting Chairside Studio. Everything you've made is safe."
                : "Your account was closed. Contact us if you'd like to reopen it."}
            </p>
            {flags.access === "paywall" && (
              <Link href={`${base}/billing`} className="inline-block rounded-md bg-brand px-5 py-2.5 font-medium text-white">
                See how to continue
              </Link>
            )}
          </div>
        ) : (
          children
        )}
      </main>
    </div>
  );
}
