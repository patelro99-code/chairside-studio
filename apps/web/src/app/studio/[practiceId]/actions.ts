"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Category } from "@chairside/content";
import type { ProviderKey } from "@chairside/media";
import { requirePracticeRole } from "@/lib/practice";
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
    return { ok: false, message: `Something went wrong: ${(err as Error).message}` };
  }
}

export async function tweakAsset(practiceId: string, itemId: string, prompt: string): Promise<StudioResult> {
  await requirePracticeRole(practiceId, [...CREATORS]);
  if (!uuid.safeParse(itemId).success || prompt.trim().length < 2) return { ok: false, message: "Describe the change, e.g. “make it warmer”." };
  try {
    const message = await tweakItem(practiceId, itemId, prompt.slice(0, 300));
    revalidatePath(`/studio/${practiceId}`);
    return { ok: true, message };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

export async function approveAsset(practiceId: string, itemId: string): Promise<ApproveResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CLINICAL]);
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
  const r = await syncWatchFolder(practiceId, 10);
  revalidatePath(`/studio/${practiceId}`);
  return r.error ? { ok: false, message: r.error } : { ok: true, message: r.imported ? `${r.imported} new photo(s) imported.` : "No new photos." };
}

export async function simulatePhotoDrop(practiceId: string, category?: Category): Promise<StudioResult> {
  const { userId } = await requirePracticeRole(practiceId, [...CLINICAL]);
  await simulateDrop(practiceId, userId, category);
  revalidatePath(`/studio/${practiceId}`);
  return { ok: true, message: "A sample photo arrived, was cleaned and tagged, and a design pack was drafted." };
}
