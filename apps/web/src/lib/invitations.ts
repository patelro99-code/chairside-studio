import "server-only";
import { appUrl } from "@/lib/app-url";
import { inviteEmail, resetEmail, sendEmail } from "@/lib/email";
import type { PracticeRole } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";

export interface InviteResult {
  invitationId: string;
  emailed: boolean;
  /** Present when no email provider is configured, so the inviter can pass it on. */
  link: string | null;
}

/**
 * Create (or reuse) the auth user, add the membership, record the invitation
 * and deliver a one-time sign-in link. Callers MUST authorise first
 * (super-admin, or owner of practiceId).
 */
export async function createInvitation(opts: {
  practiceId: string;
  practiceName: string;
  email: string;
  role: PracticeRole;
  invitedBy: string;
  inviterName?: string | null;
}): Promise<InviteResult> {
  const admin = createAdminClient();
  const email = opts.email.trim().toLowerCase();

  // 1. One-time link. New people get an "invite" link; existing users a magic link.
  let linkType: "invite" | "magiclink" = "invite";
  let generated = await admin.auth.admin.generateLink({ type: "invite", email });
  if (generated.error && /already|registered|exists/i.test(generated.error.message)) {
    linkType = "magiclink";
    generated = await admin.auth.admin.generateLink({ type: "magiclink", email });
  }
  if (generated.error || !generated.data.user) {
    throw new Error(`Could not create the invitation: ${generated.error?.message ?? "unknown error"}`);
  }
  const userId = generated.data.user.id;
  const tokenHash = generated.data.properties.hashed_token;

  // 2. Membership first, so RLS applies from their first sign-in.
  const { data: existing } = await admin
    .from("practice_members")
    .select("role")
    .eq("practice_id", opts.practiceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!existing) {
    const { error } = await admin
      .from("practice_members")
      .insert({ practice_id: opts.practiceId, user_id: userId, role: opts.role });
    if (error) throw new Error(`Could not add the team member: ${error.message}`);
  }

  // 3. Invitation record (revoke any older open one for this email first).
  await admin
    .from("practice_invitations")
    .update({ revoked_at: new Date().toISOString() })
    .eq("practice_id", opts.practiceId)
    .ilike("email", email)
    .is("accepted_at", null)
    .is("revoked_at", null);

  const link = `${appUrl()}/auth/confirm?token_hash=${encodeURIComponent(tokenHash)}&type=${linkType}&next=${encodeURIComponent("/account/password?welcome=1")}`;
  const message = inviteEmail({ practiceName: opts.practiceName, role: opts.role, link, inviterName: opts.inviterName });
  const sent = await sendEmail({ to: email, ...message });

  const { data: invitation, error: invError } = await admin
    .from("practice_invitations")
    .insert({
      practice_id: opts.practiceId,
      email,
      role: opts.role,
      user_id: userId,
      invited_by: opts.invitedBy,
      delivery: sent.delivered ? "email" : "link",
    })
    .select("id")
    .single();
  if (invError || !invitation) throw new Error(`Could not record the invitation: ${invError?.message}`);

  return { invitationId: invitation.id, emailed: sent.delivered, link: sent.delivered ? null : link };
}

/** Password reset link for an existing user. Returns the link only in sandbox mode. */
export async function createPasswordReset(email: string): Promise<{ emailed: boolean; link: string | null }> {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.generateLink({ type: "recovery", email: email.trim().toLowerCase() });
  if (error || !data.properties) return { emailed: false, link: null };
  const link = `${appUrl()}/auth/confirm?token_hash=${encodeURIComponent(data.properties.hashed_token)}&type=recovery&next=${encodeURIComponent("/account/password")}`;
  const sent = await sendEmail({ to: email, ...resetEmail(link) });
  return { emailed: sent.delivered, link: sent.delivered ? null : link };
}
