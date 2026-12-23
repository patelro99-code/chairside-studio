import { notFound } from "next/navigation";
import { requirePractice, ROLE_LABEL, type PracticeRole } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { changeRole, removeMember, revokeInvitation } from "./actions";
import { InviteForm } from "./invite-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Team · Arc" };

export default async function TeamPage({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { role, userId } = await requirePractice(practiceId);
  if (role !== "owner" && role !== "super_admin") notFound();

  const supabase = await createClient();
  const [{ data: members }, { data: invitations }] = await Promise.all([
    supabase.from("practice_members").select("user_id, role, created_at").eq("practice_id", practiceId),
    supabase
      .from("practice_invitations")
      .select("id, email, role, created_at")
      .eq("practice_id", practiceId)
      .is("accepted_at", null)
      .is("revoked_at", null)
      .order("created_at", { ascending: false }),
  ]);

  // Emails live in auth.users; read them server-side for members of this practice only.
  const admin = createAdminClient();
  const emails = new Map<string, string>();
  for (const m of members ?? []) {
    const { data } = await admin.auth.admin.getUserById(m.user_id);
    if (data.user?.email) emails.set(m.user_id, data.user.email);
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Team</h1>
        <p className="mt-1 text-sm text-slate">
          Owners manage the team and billing. Clinicians create clinical content. Marketing staff manage the brand and posting.
        </p>
      </div>

      <section>
        <h2 className="font-semibold">Members</h2>
        <ul className="mt-3 divide-y divide-stone-100 rounded-lg border border-stone-200 bg-white">
          {(members ?? []).map((m) => (
            <li key={m.user_id} className="flex items-center justify-between px-4 py-3 text-sm">
              <span>
                {emails.get(m.user_id) ?? "member"}
                {m.user_id === userId && <span className="ml-2 text-slate/80">(you)</span>}
              </span>
              <div className="flex items-center gap-3">
                <form action={changeRole.bind(null, practiceId)} className="flex items-center gap-2">
                  <input type="hidden" name="userId" value={m.user_id} />
                  <select name="role" defaultValue={m.role} className="rounded border border-stone-300 px-2 py-1">
                    {(Object.keys(ROLE_LABEL) as PracticeRole[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </select>
                  <button className="text-xs text-brand underline">Update</button>
                </form>
                {m.user_id !== userId && (
                  <form action={removeMember.bind(null, practiceId, m.user_id)}>
                    <button className="text-xs text-red-700 underline">Remove</button>
                  </form>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      {(invitations ?? []).length > 0 && (
        <section>
          <h2 className="font-semibold">Pending invitations</h2>
          <ul className="mt-3 divide-y divide-stone-100 rounded-lg border border-stone-200 bg-white">
            {invitations!.map((i) => (
              <li key={i.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <span>
                  {i.email} · {ROLE_LABEL[i.role as PracticeRole]}
                </span>
                <form action={revokeInvitation.bind(null, practiceId, i.id)}>
                  <button className="text-xs text-red-700 underline">Revoke</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <InviteForm practiceId={practiceId} />
    </div>
  );
}
