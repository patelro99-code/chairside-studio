import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { getSessionUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export type PracticeRole = "owner" | "clinician" | "marketing";

export interface PracticeContext {
  practice: {
    id: string;
    name: string;
    slug: string;
    region: string;
    locale: string;
    timezone: string;
    currency: string;
    paper_size: string;
    nhs_status: string | null;
    contact_email: string | null;
    onboarding_completed_at: string | null;
  };
  role: PracticeRole | "super_admin";
  userId: string;
}

/**
 * Load a practice the signed-in user belongs to (RLS decides). Non-members
 * get a 404 so practice IDs can't be probed.
 */
export const requirePractice = cache(async (practiceId: string): Promise<PracticeContext> => {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!/^[0-9a-f-]{36}$/.test(practiceId)) notFound();

  const supabase = await createClient();
  const { data: practice } = await supabase
    .from("practices")
    .select("id, name, slug, region, locale, timezone, currency, paper_size, nhs_status, contact_email, onboarding_completed_at")
    .eq("id", practiceId)
    .maybeSingle();
  if (!practice) notFound();

  const { data: member } = await supabase
    .from("practice_members")
    .select("role")
    .eq("practice_id", practiceId)
    .eq("user_id", user.id)
    .maybeSingle();

  const role = (member?.role as PracticeRole | undefined) ?? (user.isSuperAdmin ? "super_admin" : null);
  if (!role) notFound();
  return { practice, role, userId: user.id };
});

/** Throws a 404 unless the user has one of the roles (super-admins always pass). */
export async function requirePracticeRole(practiceId: string, roles: PracticeRole[]): Promise<PracticeContext> {
  const ctx = await requirePractice(practiceId);
  if (ctx.role !== "super_admin" && !roles.includes(ctx.role)) notFound();
  return ctx;
}

export const ROLE_LABEL: Record<PracticeRole, string> = {
  owner: "Practice owner",
  clinician: "Clinician",
  marketing: "Marketing staff",
};
