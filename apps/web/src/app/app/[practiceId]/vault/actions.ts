"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePracticeRole } from "@/lib/practice";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { enableVault, upsertVaultPatient, VaultError } from "@/lib/vault";

export type VaultState = { ok: boolean; message: string | null };

export async function turnOnVault(practiceId: string, _prev: VaultState, formData: FormData): Promise<VaultState> {
  const { userId } = await requirePracticeRole(practiceId, ["owner"]);
  if (formData.get("ack") !== "on") return { ok: false, message: "Please confirm you've read how the vault works." };
  try {
    await enableVault(practiceId, userId);
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
  revalidatePath(`/app/${practiceId}`, "layout");
  return { ok: true, message: "Clinical Vault switched on." };
}

const patientSchema = z.object({
  record: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(40),
  consent: z.string().trim().max(500).optional().transform((v) => v || null),
});

export async function addVaultPatient(practiceId: string, _prev: VaultState, formData: FormData): Promise<VaultState> {
  const { userId } = await requirePracticeRole(practiceId, ["owner", "clinician"]);
  const parsed = patientSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, message: "Enter the practice record number and a short label." };
  if (/\d{2}[/.-]\d{2}[/.-]\d{2,4}/.test(parsed.data.label)) return { ok: false, message: "Don't put dates of birth in the label." };
  try {
    await upsertVaultPatient(practiceId, userId, parsed.data.record, parsed.data.label, parsed.data.consent);
  } catch (err) {
    return { ok: false, message: err instanceof VaultError ? err.message : "Couldn't add the patient." };
  }
  revalidatePath(`/app/${practiceId}/vault`);
  return { ok: true, message: "Added. Only a keyed hash of the record number is stored." };
}

export async function shredPatient(practiceId: string, patientId: string, _prev: VaultState, formData: FormData): Promise<VaultState> {
  await requirePracticeRole(practiceId, ["owner"]);
  if (formData.get("confirm") !== "SHRED") return { ok: false, message: 'Type SHRED to confirm.' };
  const supabase = await createClient();
  const { data: paths, error } = await supabase.rpc("shred_vault_patient", { p_patient_id: patientId });
  if (error) return { ok: false, message: error.message };
  // Ciphertext is already unreadable (its key is gone); remove the objects too.
  const list = (paths as string[] | null) ?? [];
  if (list.length) await createAdminClient().storage.from("clinical-vault").remove(list);
  revalidatePath(`/app/${practiceId}/vault`);
  return { ok: true, message: `Shredded. ${list.length} encrypted file${list.length === 1 ? "" : "s"} destroyed.` };
}
