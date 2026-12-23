"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Category } from "@chairside/content";
import type { ProviderKey } from "@chairside/media";
import { workspaceFlags } from "@/lib/billing";
import { bringBackFromCanva, EditorError, editorsFor, importFromAdobe, openInCanva, revertEdits, saveQuickEdit, type QuickEdit } from "@/lib/editors";
import { requirePracticeRole } from "@/lib/practice";
import { GenerateError } from "@/lib/content/generate";
import { approveAndSchedule, runCommand, runWeeklyPack, tweakItem, type ApproveResult } from "@/lib/studio";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { setWatchFolder, simulateDrop, syncWatchFolder } from "@/lib/watch";

const CREATORS = ["owner", "clinician", "marketing"] as const;
const CLINICAL = ["owner", "clinician"] as const;
const uuid = z.uuid();

export type StudioResult = { ok: boolean; message: string; commandId?: string };

export async function runStudioCommand(practiceId: string, prompt: string, attached: string[], origin: "user" | "chip" = "user"): Promise<StudioResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  const text = z.string().trim().min(3).max(1000).safeParse(prompt);
  if (!text.success) return { ok: false, message: "Tell the studio what you'd like to make." };
  const ids = z.array(uuid).max(10).safeParse(attached);
  try {
    const r = await runCommand({ practiceId, userId, prompt: text.data, origin, attachedAssetIds: ids.success ? ids.data : [] });
    revalidatePath(`/studio/${practiceId}`);
    return { ok: true, message: r.plan.summary, commandId: r.commandId };
  } catch (err) {
    return { ok: false, message: err instanceof GenerateError ? err.message : `Something went wrong: ${(err as Error).message}` };
  }
}

export async function tweakAsset(practiceId: string, itemId: string, prompt: string): Promise<StudioResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  if (!uuid.safeParse(itemId).success || prompt.trim().length < 2) return { ok: false, message: "Describe the change, e.g. “make it warmer”." };
  try {
    const message = await tweakItem(practiceId, itemId, prompt.slice(0, 300), userId);
    revalidatePath(`/studio/${practiceId}`);
    return { ok: true, message };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

export async function approveAsset(practiceId: string, itemId: string): Promise<ApproveResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  if (!uuid.safeParse(itemId).success) return { ok: false, message: "Design not found." };
  const r = await approveAndSchedule(practiceId, itemId, userId);
  revalidatePath(`/studio/${practiceId}`);
  return r;
}

/** One tap: the clinician confirms the photo(s) show nothing identifying. */
export async function confirmPhotos(practiceId: string, assetIds: string[]): Promise<StudioResult> {
  await requirePracticeRole(practiceId, [...CLINICAL]);
  const ids = z.array(uuid).max(10).parse(assetIds);
  const supabase = await createClient();
  for (const id of ids) {
    const { error } = await supabase.rpc("confirm_anonymisation", { p_asset_id: id });
    if (error) return { ok: false, message: error.message };
  }
  revalidatePath(`/studio/${practiceId}`);
  return { ok: true, message: "Thanks. Photo confirmed as anonymous." };
}

export async function dismissAsset(practiceId: string, itemId: string): Promise<void> {
  await requirePracticeRole(practiceId, [...CREATORS]);
  await createAdminClient().from("content_items").update({ status: "archived" }).eq("id", itemId).eq("practice_id", practiceId);
  revalidatePath(`/studio/${practiceId}`);
}

/** Undo for Dismiss. It comes back as a draft, so it still needs approving. */
export async function undoDismiss(practiceId: string, itemId: string): Promise<void> {
  await requirePracticeRole(practiceId, [...CREATORS]);
  if (!uuid.safeParse(itemId).success) return;
  await createAdminClient().from("content_items").update({ status: "draft" }).eq("id", itemId).eq("practice_id", practiceId).eq("status", "archived");
  revalidatePath(`/studio/${practiceId}`);
}

// --- Settings drawer: autopilot, photo sync ---------------------------------

export async function setAutopilot(practiceId: string, input: { weekly?: boolean; mode?: "one_tap" | "full" }): Promise<StudioResult> {
  await requirePracticeRole(practiceId, ["owner"]);
  const update: Record<string, unknown> = {};
  if (typeof input.weekly === "boolean") update.autopilot_weekly = input.weekly;
  if (input.mode === "one_tap" || input.mode === "full") update.autopilot_mode = input.mode;
  await createAdminClient().from("practices").update(update).eq("id", practiceId);
  revalidatePath(`/studio/${practiceId}`);
  return { ok: true, message: "Autopilot updated." };
}

export async function runWeeklyNow(practiceId: string): Promise<StudioResult> {
  await requirePracticeRole(practiceId, ["owner", "marketing"]);
  try {
    await runWeeklyPack(practiceId);
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
  revalidatePath(`/studio/${practiceId}`);
  return { ok: true, message: "This week's goodwill pack is ready below." };
}

export async function autoConnectFolder(practiceId: string, provider: ProviderKey): Promise<StudioResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CLINICAL]);
  try {
    const f = await setWatchFolder({ practiceId, userId, provider, create: false, auto: true });
    revalidatePath(`/studio/${practiceId}`);
    return { ok: true, message: `Watching ${f.name}. New photos sync automatically.` };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

export async function syncNow(practiceId: string): Promise<StudioResult> {
  await requirePracticeRole(practiceId, [...CLINICAL]);
  const r = await syncWatchFolder(practiceId);
  revalidatePath(`/studio/${practiceId}`);
  return r.error ? { ok: false, message: r.error } : { ok: true, message: r.imported ? `${r.imported} new file(s) found. They appear here as they finish.` : "No new photos." };
}

export async function simulatePhotoDrop(practiceId: string, category?: Category): Promise<StudioResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CLINICAL]);
  await simulateDrop(practiceId, userId, category);
  revalidatePath(`/studio/${practiceId}`);
  return { ok: true, message: "A sample before/after case arrived: classified, paired, polished, and waiting for consent below." };
}

// --- Editing: built-in editor (all plans), Canva & Adobe Express (Studio Pro) ---


export async function quickEdit(practiceId: string, itemId: string, edit: QuickEdit): Promise<StudioResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  if (!uuid.safeParse(itemId).success) return { ok: false, message: "Design not found." };
  const passed = await saveQuickEdit(practiceId, itemId, edit, userId);
  revalidatePath(`/studio/${practiceId}`);
  return { ok: true, message: passed ? "Saved. It needs approving again." : "Saved. It breaks a patient-protection rule, so it has to change before approval." };
}

export async function editInCanva(practiceId: string, itemId: string): Promise<{ ok: boolean; message: string; url?: string; connect?: string }> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  const flags = await workspaceFlags(practiceId);
  if (editorsFor(flags.pro).canva !== "live") return { ok: false, message: "Canva editing is part of Studio Pro." };
  try {
    const url = await openInCanva(practiceId, itemId, userId);
    if (!url) return { ok: false, message: "Connect Canva once to start editing.", connect: `/api/editors/canva/start?practice=${practiceId}&item=${itemId}` };
    revalidatePath(`/studio/${practiceId}`);
    return { ok: true, message: "Opened in Canva. Come back and press “Bring back” when you're done.", url };
  } catch (err) {
    return { ok: false, message: err instanceof EditorError ? err.message : "Canva didn't respond. Try again." };
  }
}

export async function bringBackCanva(practiceId: string, itemId: string): Promise<StudioResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  try {
    const n = await bringBackFromCanva(practiceId, itemId, userId);
    revalidatePath(`/studio/${practiceId}`);
    return { ok: true, message: `Brought back ${n} page${n === 1 ? "" : "s"} from Canva.` };
  } catch (err) {
    return { ok: false, message: err instanceof EditorError ? err.message : "Couldn't fetch the design from Canva." };
  }
}

export async function saveFromAdobe(practiceId: string, itemId: string, dataUrls: string[]): Promise<StudioResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  if (!(await workspaceFlags(practiceId)).pro) return { ok: false, message: "Adobe Express editing is part of Studio Pro." };
  try {
    await importFromAdobe(practiceId, itemId, userId, z.array(z.string().max(21_000_000)).max(10).parse(dataUrls));
    revalidatePath(`/studio/${practiceId}`);
    return { ok: true, message: "Saved from Adobe Express." };
  } catch (err) {
    return { ok: false, message: err instanceof EditorError ? err.message : "Couldn't save the edited design." };
  }
}

export async function revertDesign(practiceId: string, itemId: string): Promise<StudioResult> {
  await requirePracticeRole(practiceId, [...CREATORS]);
  await revertEdits(practiceId, itemId);
  revalidatePath(`/studio/${practiceId}`);
  return { ok: true, message: "Back to the Arc design." };
}

export async function confirmDisclosures(practiceId: string, itemId: string): Promise<StudioResult> {
  await requirePracticeRole(practiceId, [...CLINICAL]);
  await createAdminClient().from("content_items").update({ edited_disclosure_confirmed: true }).eq("id", itemId).eq("practice_id", practiceId);
  return { ok: true, message: "Confirmed." };
}

// --- Consent gate (clinical cases) ---

export async function confirmCaseConsent(practiceId: string, caseId: string, input: import("@chairside/content").ConsentFormInput): Promise<StudioResult> {
  await requirePracticeRole(practiceId, [...CLINICAL]);
  if (!uuid.safeParse(caseId).success) return { ok: false, message: "Case not found." };
  // Through the user's own session, so the database records exactly who recorded it, and checks the role.
  const { recordConsent } = await import("@/lib/consent");
  const rec = await recordConsent(caseId, {
    channels: Array.isArray(input?.channels) ? input.channels.slice(0, 10).map(String) : [],
    fullFace: Boolean(input?.fullFace),
    photosCheckedNoFullFace: Boolean(input?.photosCheckedNoFullFace),
    signedOn: String(input?.signedOn ?? ""),
    expiresOn: input?.expiresOn ? String(input.expiresOn) : null,
    documentSha256: input?.documentSha256 ? String(input.documentSha256).toLowerCase() : null,
  });
  if (!rec.ok) return rec;
  const { resumeCaseDrafting } = await import("@/lib/cases-drafting");
  const kit = await resumeCaseDrafting(practiceId, caseId);
  revalidatePath(`/studio/${practiceId}`);
  if (kit.ok) return { ok: true, message: "Consent recorded. The campaign is ready for review." };
  if (kit.code === "cap_reached") return { ok: true, message: `Consent recorded. ${kit.message}; the campaign will be made then.` };
  if (kit.code === "paused") return { ok: true, message: "Consent recorded. Campaigns are paused for this practice; it'll be made when they resume." };
  return { ok: true, message: `Consent recorded. ${kit.message}` };
}

/** Withdraw consent: as easy as giving it. Owner, clinician or marketing; reason optional. */
export async function withdrawCaseConsent(practiceId: string, caseId: string, reason: string | null): Promise<import("@/lib/consent").WithdrawResult> {
  await requirePracticeRole(practiceId, [...CREATORS]);
  if (!uuid.safeParse(caseId).success) return { ok: false, message: "Case not found.", cancelled: 0, providerFailures: 0, published: [] };
  const { withdrawConsent } = await import("@/lib/consent");
  const r = await withdrawConsent(caseId, reason ? reason.slice(0, 500) : null);
  revalidatePath(`/studio/${practiceId}`);
  return r;
}

export async function declineCase(practiceId: string, caseId: string): Promise<StudioResult> {
  await requirePracticeRole(practiceId, [...CLINICAL]);
  if (!uuid.safeParse(caseId).success) return { ok: false, message: "Case not found." };
  await createAdminClient().from("clinical_cases").update({ status: "archived" }).eq("id", caseId).eq("practice_id", practiceId);
  revalidatePath(`/studio/${practiceId}`);
  return { ok: true, message: "Kept out of marketing." };
}

/** Unblock a campaign after the patient has consented again. Approved designs go back for review. */
export async function unblockKitAction(practiceId: string, kitId: string, note: string | null): Promise<StudioResult> {
  await requirePracticeRole(practiceId, [...CLINICAL]);
  if (!uuid.safeParse(kitId).success) return { ok: false, message: "Campaign not found." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("unblock_campaign_kit", { p_kit_id: kitId, p_note: note ? note.slice(0, 300) : null });
  if (error) return { ok: false, message: error.message.replace(/^consent:\s*/, "") };
  revalidatePath(`/studio/${practiceId}`);
  const demoted = (data as { demoted_items?: number } | null)?.demoted_items ?? 0;
  return { ok: true, message: demoted ? `Unblocked. ${demoted} approved design${demoted === 1 ? "" : "s"} went back for review.` : "Unblocked. Review the campaign again before scheduling." };
}

// --- Phase 5: campaign review ---

export async function approveKitAction(practiceId: string, kitId: string): Promise<import("@/lib/kit-review").KitApproveResult> {
  if (!uuid.safeParse(kitId).success) return { ok: false, message: "Campaign not found.", approved: 0, skipped: [] };
  const { data: kit } = await createAdminClient().from("campaign_kits").select("is_clinical").eq("id", kitId).eq("practice_id", practiceId).maybeSingle();
  if (!kit) return { ok: false, message: "Campaign not found.", approved: 0, skipped: [] };
  // The database decides design by design: clinical claims, cases, offers and notices need the owner or a clinician.
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  const { approveKit } = await import("@/lib/kit-review");
  const r = await approveKit(practiceId, kitId, userId);
  revalidatePath(`/studio/${practiceId}`);
  return r;
}

const editRequestSchema = z.object({ kitId: uuid.nullable(), itemId: uuid.nullable(), note: z.string().trim().min(3).max(1000) });

/** Send a note to the Arc team (Master Console queue). Runs as the user; RLS stamps who asked. */
export async function requestEdit(practiceId: string, input: { kitId: string | null; itemId: string | null; note: string }): Promise<StudioResult> {
  await requirePracticeRole(practiceId, [...CREATORS]);
  const p = editRequestSchema.safeParse(input);
  if (!p.success || (!p.data.kitId && !p.data.itemId)) return { ok: false, message: "Tell us what to change (at least a few words)." };
  const supabase = await createClient();
  const { error } = await supabase.from("edit_requests").insert({ practice_id: practiceId, kit_id: p.data.kitId, item_id: p.data.itemId, note: p.data.note });
  if (error) return { ok: false, message: "Couldn't send that request." };
  revalidatePath(`/studio/${practiceId}`);
  return { ok: true, message: "Sent. We'll make the change and let you know here." };
}

/** Campaign colour (or back to Brand Kit). Creators only; never edits the Brand Kit. */
export async function setKitThemeAction(practiceId: string, kitId: string, accent: string | null): Promise<StudioResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  if (!uuid.safeParse(kitId).success) return { ok: false, message: "Campaign not found." };
  const { setKitTheme } = await import("@/lib/kit-review");
  const r = await setKitTheme(practiceId, kitId, accent, userId);
  revalidatePath(`/studio/${practiceId}`);
  return { ok: r.ok, message: r.message };
}
