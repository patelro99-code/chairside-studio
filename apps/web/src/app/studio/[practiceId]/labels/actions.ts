"use server";

import { revalidatePath } from "next/cache";
import { cleanLabels } from "@chairside/content";
import { requirePracticeRole } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";

export type Result = { ok: boolean; message: string };

export async function saveLabels(practiceId: string, raw: unknown): Promise<Result> {
  await requirePracticeRole(practiceId, ["owner", "clinician", "marketing"]);
  const labels = cleanLabels(raw);
  const db = createAdminClient();
  const { error } = await db.from("practice_brand_profiles").update({ label_settings: labels }).eq("practice_id", practiceId);
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/studio/${practiceId}`, "layout");
  return { ok: true, message: "Saved. Approved designs go back to draft, because their labels have changed." };
}
