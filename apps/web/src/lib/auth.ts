import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export interface SessionUser {
  id: string;
  email: string | null;
  isSuperAdmin: boolean;
}

/** The verified signed-in user, or null. Cached per request. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const supabase = await createClient();
  // getUser() validates the JWT with Supabase Auth (never trust the cookie alone).
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;

  // RLS lets a user read only their own platform_admins row.
  const { data: adminRow } = await supabase
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", data.user.id)
    .maybeSingle();

  return { id: data.user.id, email: data.user.email ?? null, isSuperAdmin: Boolean(adminRow) };
});

/**
 * Gate for every super-admin page AND server action.
 * Signed-out users go to /login; signed-in non-admins get a 404 so the
 * admin area's existence is not revealed.
 */
export async function requireSuperAdmin(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  if (!user.isSuperAdmin) notFound();
  return user;
}
