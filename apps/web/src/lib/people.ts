import "server-only";
import { ROLE_LABEL, type PracticeRole } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export interface Person {
  name: string;
  /** Their role at this practice today. Null once they have left. */
  role: string | null;
}

/**
 * Names for people recorded on this practice's own items. Reads run as the signed-in person, so only colleagues'
 * names come back. An email is looked up only for someone who is a member of this practice now.
 */
export async function peopleIn(practiceId: string, ids: Array<string | null | undefined>): Promise<Map<string, Person>> {
  const wanted = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  const out = new Map<string, Person>();
  if (!wanted.length) return out;
  const supabase = await createClient();
  const [{ data: profiles }, { data: members }] = await Promise.all([
    supabase.from("profiles").select("id, full_name").in("id", wanted),
    supabase.from("practice_members").select("user_id, role").eq("practice_id", practiceId).in("user_id", wanted),
  ]);
  const names = new Map((profiles ?? []).map((p) => [p.id as string, ((p.full_name as string | null) ?? "").trim()]));
  const roles = new Map((members ?? []).map((m) => [m.user_id as string, m.role as PracticeRole]));
  for (const id of wanted) {
    const role = roles.get(id);
    let name = names.get(id) || "";
    if (!name && role) name = (await createAdminClient().auth.admin.getUserById(id)).data.user?.email ?? "";
    out.set(id, { name: name || (role ? "a team member" : "someone no longer in the team"), role: role ? ROLE_LABEL[role] : null });
  }
  return out;
}

export const ukDateTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" });

/** "Approved by Olive Owner, practice owner, on 23 Dec 2026, 10:15". */
export function approvedLine(a: { by: Person | null; at: string | null; via: string | null }): string {
  const who = a.by ? `by ${a.by.name}${a.by.role ? `, ${a.by.role.toLowerCase()},` : ""}` : a.via === "autopilot" ? "automatically by Autopilot" : "";
  return ["Approved", who, a.at ? `on ${ukDateTime(a.at)}` : ""].filter(Boolean).join(" ");
}
