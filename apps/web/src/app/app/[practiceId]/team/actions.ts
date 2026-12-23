"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { createInvitation } from "@/lib/invitations";
import { requirePracticeRole } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type TeamActionState = { ok: boolean; message: string | null; link?: string | null };

const inviteSchema = z.object({
  email: z.email().max(320),
  role: z.enum(["owner", "clinician", "marketing"]),
});

export async function inviteMember(practiceId: string, _prev: TeamActionState, formData: FormData): Promise<TeamActionState> {
  const { practice, userId } = await requirePracticeRole(practiceId, ["owner"]);
  const parsed = inviteSchema.safeParse({ email: formData.get("email"), role: formData.get("role") });
  if (!parsed.success) return { ok: false, message: "Enter a valid email and choose a role." };
  const me = await getSessionUser();
  try {
    const r = await createInvitation({
      practiceId,
      practiceName: practice.name,
      email: parsed.data.email,
      role: parsed.data.role,
      invitedBy: userId,
      inviterName: me?.email ?? practice.name,
    });
    revalidatePath(`/app/${practiceId}/team`);
    return { ok: true, link: r.link, message: r.emailed ? `Invitation emailed to ${parsed.data.email}.` : "Email isn't set up yet. Send this one-time link yourself:" };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

export async function revokeInvitation(practiceId: string, invitationId: string): Promise<void> {
  await requirePracticeRole(practiceId, ["owner"]);
  // Invitations have no update policy for practice users; the server writes, scoped to this practice.
  await createAdminClient()
    .from("practice_invitations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", invitationId)
    .eq("practice_id", practiceId)
    .is("accepted_at", null);
  revalidatePath(`/app/${practiceId}/team`);
}

const roleSchema = z.object({ userId: z.uuid(), role: z.enum(["owner", "clinician", "marketing"]) });

export async function changeRole(practiceId: string, formData: FormData): Promise<void> {
  await requirePracticeRole(practiceId, ["owner"]);
  const parsed = roleSchema.safeParse({ userId: formData.get("userId"), role: formData.get("role") });
  if (!parsed.success) return;
  const supabase = await createClient();
  // RLS + the keep_one_owner trigger stop the last owner being demoted.
  await supabase.from("practice_members").update({ role: parsed.data.role }).eq("practice_id", practiceId).eq("user_id", parsed.data.userId);
  revalidatePath(`/app/${practiceId}/team`);
}

export async function removeMember(practiceId: string, memberId: string): Promise<void> {
  const { userId } = await requirePracticeRole(practiceId, ["owner"]);
  if (memberId === userId) return;
  const supabase = await createClient();
  await supabase.from("practice_members").delete().eq("practice_id", practiceId).eq("user_id", memberId);
  revalidatePath(`/app/${practiceId}/team`);
}
