"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { validatePost, type Platform } from "@chairside/content";
import { requirePracticeRole } from "@/lib/practice";
import { cancelPost, schedulePost, schedulable, socialLinkUrl, refreshLinkedPlatforms } from "@/lib/social";
import { approvedCaption, plain } from "@/lib/signoff";
import { createClient } from "@/lib/supabase/server";

export type ScheduleState = { ok: boolean; message: string | null };
const ROLES = ["owner", "marketing"] as const;

const schema = z.object({
  itemId: z.uuid(),
  when: z.string().min(10),
  tz: z.string().max(60).optional(),
});

export async function scheduleItem(practiceId: string, _prev: ScheduleState, formData: FormData): Promise<ScheduleState> {
  const { practice, userId } = await requirePracticeRole(practiceId, [...ROLES]);
  const parsed = schema.safeParse({ itemId: formData.get("itemId"), when: formData.get("when"), tz: formData.get("tz") ?? undefined });
  if (!parsed.success) return { ok: false, message: "Choose a date and time." };
  const platforms = formData.getAll("platforms").map(String) as Platform[];
  // datetime-local has no zone; the browser sends its offset in minutes.
  const offset = Number(formData.get("offset") ?? 0);
  const scheduledFor = new Date(new Date(`${parsed.data.when}:00Z`).getTime() + offset * 60_000);

  const supabase = await createClient();
  const { data: item } = await supabase.from("content_items").select("format, status, body, compliance").eq("id", parsed.data.itemId).eq("practice_id", practiceId).single();
  if (!item || item.status !== "approved") return { ok: false, message: "Only approved content can be scheduled." };
  if (!schedulable(item.format)) return { ok: false, message: "Reels and videos: download the rendered video and upload it in your social app for now." };
  // Only the approved caption goes out; anything the form sends is ignored.
  const caption = approvedCaption(item as Parameters<typeof approvedCaption>[0]);
  const errors = validatePost({ platforms, caption, mediaCount: 1, isVideo: false, scheduledFor });
  if (errors.length) return { ok: false, message: errors.join(" ") };
  try {
    await schedulePost({ practiceId, practiceName: practice.name, userId, itemId: parsed.data.itemId, platforms, caption, scheduledFor });
  } catch (err) {
    return { ok: false, message: `Scheduling failed: ${plain((err as Error).message)}` };
  }
  revalidatePath(`/app/${practiceId}/schedule`);
  redirect(`/app/${practiceId}/schedule`);
}

export async function cancelScheduled(practiceId: string, postId: string): Promise<void> {
  await requirePracticeRole(practiceId, [...ROLES]);
  await cancelPost(practiceId, postId);
  revalidatePath(`/app/${practiceId}/schedule`);
}

export async function linkAccounts(practiceId: string): Promise<void> {
  const { practice } = await requirePracticeRole(practiceId, ["owner", "marketing"]);
  const url = await socialLinkUrl(practiceId, practice.name);
  if (url) redirect(url);
  redirect(`/app/${practiceId}/schedule?link=unavailable`);
}

export async function refreshAccounts(practiceId: string): Promise<void> {
  const { practice } = await requirePracticeRole(practiceId, ["owner", "marketing"]);
  await refreshLinkedPlatforms(practiceId, practice.name);
  revalidatePath(`/app/${practiceId}/schedule`);
}
