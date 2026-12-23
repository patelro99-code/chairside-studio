import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Choose a practice · Arc" };

export default async function StudioPicker() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const supabase = await createClient();
  const { data } = await supabase.from("practice_members").select("practices(id, name)").eq("user_id", user.id);
  const practices = (data ?? []).map((m) => m.practices as unknown as { id: string; name: string } | null).filter((p): p is { id: string; name: string } => Boolean(p));
  if (practices.length === 1) redirect(`/studio/${practices[0].id}`);
  if (practices.length === 0 && user.isSuperAdmin) redirect("/admin");

  return (
    <main className="min-h-screen bg-gradient-to-br from-sky-50 via-white to-rose-50 px-6 py-20">
      <div className="mx-auto max-w-lg">
        <h1 className="text-3xl font-bold tracking-tight">Choose a practice</h1>
        {practices.length === 0 ? (
          <p className="mt-4 text-slate">You&apos;re not part of a practice yet. Ask your practice owner to invite you.</p>
        ) : (
          <ul className="mt-6 space-y-3">
            {practices.map((p) => (
              <li key={p.id}>
                <Link href={`/studio/${p.id}`} className="block rounded-2xl bg-white px-5 py-4 font-semibold shadow-sm ring-1 ring-stone-200 hover:ring-sky-400">
                  {p.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {user.isSuperAdmin && <Link href="/admin" className="mt-6 inline-block text-sm text-sky-700 underline">Super-Admin console</Link>}
      </div>
    </main>
  );
}
