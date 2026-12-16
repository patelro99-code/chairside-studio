"use server";

import { revalidatePath } from "next/cache";
import { ALL_REGIONS, cleanLabels, type Region } from "@chairside/content";
import { requirePracticeRole } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";

export type Result = { ok: boolean; message: string };

export async function saveLabels(practiceId: string, raw: unknown, region: string): Promise<Result> {
  await requirePracticeRole(practiceId, ["owner", "clinician", "marketing"]);
  const labels = cleanLabels(raw);
  const db = createAdminClient();
  const { error } = await db.from("practice_brand_profiles").update({ label_settings: labels }).eq("practice_id", practiceId);
  if (error) return { ok: false, message: error.message };
  if ((ALL_REGIONS as string[]).includes(region)) {
    const { error: e2 } = await db.from("practices").update({ region: region as Region }).eq("id", practiceId);
    if (e2) return { ok: false, message: e2.message };
  }
  revalidatePath(`/studio/${practiceId}`, "layout");
  return { ok: true, message: "Saved. New and re-opened designs use these labels." };
}
