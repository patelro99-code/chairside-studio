import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePractice, requirePracticeRole } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata = { title: "Clinician register · Arc" };

async function addClinician(practiceId: string, formData: FormData) {
  "use server";
  await requirePracticeRole(practiceId, ["owner"]);
  const parsed = z
    .object({
      display_name: z.string().trim().min(2).max(80),
      registration_number: z.string().trim().regex(/^\d{4,8}$/).optional().or(z.literal("")),
      specialist_list: z.string().trim().max(80).optional(),
    })
    .safeParse(Object.fromEntries(formData));
  if (!parsed.success) return;
  const supabase = await createClient();
  await supabase.from("practice_clinicians").insert({
    practice_id: practiceId,
    display_name: parsed.data.display_name,
    registration_number: parsed.data.registration_number || null,
    specialist_list: parsed.data.specialist_list || null,
  });
  revalidatePath(`/app/${practiceId}/clinicians`);
}

async function toggleClinician(practiceId: string, id: string, active: boolean) {
  "use server";
  await requirePracticeRole(practiceId, ["owner"]);
  const supabase = await createClient();
  await supabase.from("practice_clinicians").update({ active }).eq("id", id).eq("practice_id", practiceId);
  revalidatePath(`/app/${practiceId}/clinicians`);
}

export default async function CliniciansPage({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { role } = await requirePractice(practiceId);
  const isOwner = role === "owner" || role === "super_admin";
  const supabase = await createClient();
  const { data } = await supabase.from("practice_clinicians").select("id, display_name, registration_number, specialist_list, active").eq("practice_id", practiceId).order("display_name");

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Clinician register</h1>
        <p className="mt-1 text-sm text-slate">
          Names and GDC numbers shown on your publicity. Only list a specialty if the clinician is on that GDC specialist list.
        </p>
      </div>
      <ul className="divide-y divide-stone-100 rounded-lg border border-stone-200 bg-white">
        {(data ?? []).length === 0 && <li className="px-4 py-3 text-sm text-slate/80">No clinicians yet.</li>}
        {(data ?? []).map((c) => (
          <li key={c.id} className="flex items-center justify-between px-4 py-3 text-sm">
            <span className={c.active ? "" : "text-stone-400 line-through"}>
              {c.display_name} · {c.registration_number ? `GDC ${c.registration_number}` : <span className="text-red-700">no GDC number</span>}
              {c.specialist_list && <span className="ml-2 text-xs text-slate/80">Specialist list: {c.specialist_list}</span>}
            </span>
            {isOwner && (
              <form action={toggleClinician.bind(null, practiceId, c.id, !c.active)}>
                <button className="text-xs text-slate underline">{c.active ? "Deactivate" : "Reactivate"}</button>
              </form>
            )}
          </li>
        ))}
      </ul>
      {isOwner && (
        <form action={addClinician.bind(null, practiceId)} className="grid gap-3 rounded-lg border border-stone-200 bg-white p-4 text-sm sm:grid-cols-3">
          <input name="display_name" required placeholder="Dr Jane Smith" className="rounded-md border border-stone-300 px-3 py-2" />
          <input name="registration_number" placeholder="GDC number" inputMode="numeric" className="rounded-md border border-stone-300 px-3 py-2" />
          <input name="specialist_list" placeholder="Specialist list (if any)" className="rounded-md border border-stone-300 px-3 py-2" />
          <button className="rounded-md bg-brand px-4 py-2 text-white sm:col-span-3 sm:justify-self-start">Add clinician</button>
        </form>
      )}
    </div>
  );
}
