import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PracticePicker() {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const supabase = await createClient();
  const { data } = await supabase.from("practice_members").select("role, practices(id, name)").eq("user_id", user.id);
  const practices = (data ?? [])
    .map((m) => m.practices as unknown as { id: string; name: string } | null)
    .filter((p): p is { id: string; name: string } => Boolean(p));

  if (practices.length === 1) redirect(`/app/${practices[0].id}`);

  return (
    <main className="mx-auto max-w-xl px-6 py-20">
      <h1 className="text-2xl font-semibold text-brand">Your practices</h1>
      {practices.length === 0 ? (
        <p className="mt-4 text-stone-600">
          You&apos;re not part of a practice yet. Ask your practice owner to invite you.
          {user.isSuperAdmin && (
            <>
              {" "}
              <Link href="/admin" className="text-brand underline">
                Go to Super-Admin
              </Link>
            </>
          )}
        </p>
      ) : (
        <ul className="mt-6 space-y-2">
          {practices.map((p) => (
            <li key={p.id}>
              <Link href={`/app/${p.id}`} className="block rounded-lg border border-stone-200 bg-white px-4 py-3 hover:border-brand">
                {p.name}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <form action="/auth/signout" method="post" className="mt-10">
        <button className="text-sm text-stone-500 underline">Sign out</button>
      </form>
    </main>
  );
}
