import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";

export default async function Home() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (user.isSuperAdmin) redirect("/admin");

  // Practice dashboards arrive in Sprint 2.
  return (
    <main className="mx-auto max-w-xl px-6 py-24">
      <h1 className="text-2xl font-semibold">You&apos;re signed in</h1>
      <p className="mt-3 text-stone-600">
        Your practice workspace is being set up. You&apos;ll receive an email when it&apos;s ready.
      </p>
      <form action="/auth/signout" method="post" className="mt-8">
        <button className="rounded-md border border-stone-300 px-4 py-2 text-sm hover:bg-stone-100">Sign out</button>
      </form>
    </main>
  );
}
