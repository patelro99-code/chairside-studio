import "server-only";
import { classifyTopic, type Category, type CaseType } from "@chairside/content";
import { runAutopilotForAsset } from "@/lib/autopilot";
import { caseGate } from "@/lib/cases";
import { createAdminClient } from "@/lib/supabase/admin";

const CATEGORY_FOR: Record<CaseType, Category> = {
  bonding: "bonding",
  full_arch: "implants",
  invisalign: "orthodontics",
  hygiene: "hygiene",
  team_lifestyle: "preventive",
  unclassified: "preventive",
};

/** After consent: draft once per case, from its "after" photo (or first photo). Gate re-checked here. */
export async function resumeCaseDrafting(practiceId: string, caseId: string): Promise<boolean> {
  const gate = await caseGate(caseId);
  if (!gate.ok) return false;
  const { data: c } = await createAdminClient().from("clinical_cases").select("case_type, title, before_asset_ids, after_asset_ids, other_asset_ids").eq("id", caseId).eq("practice_id", practiceId).single();
  const asset = c?.after_asset_ids[0] ?? c?.before_asset_ids[0] ?? c?.other_asset_ids[0];
  if (!c || !asset) return false;
  const category = CATEGORY_FOR[c.case_type as CaseType] ?? (classifyTopic(c.title ?? "") as Category);
  await runAutopilotForAsset({ practiceId, assetId: asset, source: "watch_folder", category, userId: null });
  return true;
}
