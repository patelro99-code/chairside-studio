"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { TREATMENT_KEYS, type EnquiryStage, type Treatment } from "@chairside/content";
import { z } from "zod";
import { createLandingDraft, saveLandingDraft, setLandingStatus } from "@/lib/enquiries";
import { requirePracticeRole } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";

export type Result = { ok: boolean; message: string };
const TEAM = ["owner", "clinician", "marketing"] as const;
const CLINICAL = ["owner", "clinician"] as const;
const uuid = z.uuid();
const STAGES: EnquiryStage[] = ["contacted", "consult_booked", "consult_attended", "treatment_accepted", "treatment_started", "no_show", "not_proceeding", "erased"];

/** The weekly check-in and corrections. The database enforces which moves are allowed. */
export async function moveEnquiry(practiceId: string, enquiryId: string, to: EnquiryStage): Promise<Result> {
  await requirePracticeRole(practiceId, [...TEAM]);
  if (!uuid.safeParse(enquiryId).success || !STAGES.includes(to)) return { ok: false, message: "Enquiry not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_enquiry_stage", { p_enquiry_id: enquiryId, p_to: to, p_reason: "checkin" });
  if (error) return { ok: false, message: error.message.replace(/^An enquiry/, "This enquiry") };
  revalidatePath(`/studio/${practiceId}/enquiries`);
  return { ok: true, message: to === "erased" ? "Contact details erased." : "Updated." };
}

export async function newTreatmentPage(practiceId: string, treatment: Treatment): Promise<Result> {
  const { userId } = await requirePracticeRole(practiceId, [...TEAM]);
  if (!TREATMENT_KEYS.includes(treatment)) return { ok: false, message: "Choose a treatment." };
  const id = await createLandingDraft(practiceId, userId, treatment);
  redirect(`/studio/${practiceId}/enquiries/pages/${id}`);
}

export async function saveTreatmentPage(practiceId: string, pageId: string, content: unknown): Promise<Result & { findings?: Array<{ severity: string; message: string; fix?: string }> }> {
  await requirePracticeRole(practiceId, [...TEAM]);
  if (!uuid.safeParse(pageId).success) return { ok: false, message: "Page not found." };
  try {
    const c = await saveLandingDraft(practiceId, pageId, content);
    revalidatePath(`/studio/${practiceId}/enquiries/pages/${pageId}`);
    return { ok: true, message: c.passed ? "Saved. Ready for a clinician to approve." : "Saved, with changes needed before approval.", findings: c.findings };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

export async function setTreatmentPageStatus(practiceId: string, pageId: string, status: "approved" | "draft" | "archived"): Promise<Result> {
  const { userId } = await requirePracticeRole(practiceId, status === "approved" ? [...CLINICAL] : [...TEAM]);
  if (!uuid.safeParse(pageId).success) return { ok: false, message: "Page not found." };
  try {
    await setLandingStatus(practiceId, pageId, userId, status);
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
  revalidatePath(`/studio/${practiceId}/enquiries`);
  revalidatePath(`/studio/${practiceId}/enquiries/pages/${pageId}`);
  return { ok: true, message: status === "approved" ? "Published. New campaign links and QR codes will point here." : status === "draft" ? "Back to draft. The page is offline until approved again." : "Archived." };
}

const phoneSchema = z.string().trim().regex(/^[0-9 +()-]{7,20}$/, "Use digits, spaces and + ( ) - only.");

export async function savePracticePhone(practiceId: string, phone: string): Promise<Result> {
  await requirePracticeRole(practiceId, ["owner"]);
  const p = phoneSchema.safeParse(phone);
  if (!p.success) return { ok: false, message: p.error.issues[0].message };
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const { error } = await createAdminClient().from("practices").update({ public_phone: p.data }).eq("id", practiceId);
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/studio/${practiceId}/enquiries`);
  return { ok: true, message: "Saved." };
}

/** Owner only (RLS too). Pounds in, pence stored. Blank clears the value. */
export async function saveTreatmentValues(practiceId: string, values: Record<string, string>): Promise<Result> {
  await requirePracticeRole(practiceId, ["owner"]);
  const supabase = await createClient();
  for (const t of TREATMENT_KEYS) {
    const raw = (values[t] ?? "").replace(/[£,\s]/g, "");
    if (raw === "") {
      await supabase.from("treatment_values").delete().eq("practice_id", practiceId).eq("treatment", t);
      continue;
    }
    const pounds = Number(raw);
    if (!Number.isFinite(pounds) || pounds < 0 || pounds > 100000) return { ok: false, message: "Enter amounts in pounds, up to £100,000." };
    const { error } = await supabase.from("treatment_values").upsert({ practice_id: practiceId, treatment: t, typical_value_pence: Math.round(pounds * 100) });
    if (error) return { ok: false, message: error.message };
  }
  revalidatePath(`/studio/${practiceId}/enquiries`);
  return { ok: true, message: "Saved. Used only for your estimate; never shown to patients." };
}
