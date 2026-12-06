import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { PasswordForm } from "./password-form";

export default async function PasswordPage({ searchParams }: { searchParams: Promise<{ welcome?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const { welcome } = await searchParams;

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <h1 className="text-2xl font-semibold text-brand">{welcome ? "Welcome to Chairside Studio" : "Choose a new password"}</h1>
      <p className="mt-2 text-sm text-stone-600">
        {welcome ? "Set a password for " : "Signed in as "}
        <strong>{user.email}</strong>. Use at least 12 characters.
      </p>
      <PasswordForm />
    </main>
  );
}
