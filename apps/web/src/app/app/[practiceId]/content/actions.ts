"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { FORMATS, type ContentBody, type ContentFormat } from "@chairside/content";
import { ITEM_COLUMNS, runCompliance, type ContentItemRow } from "@/lib/content/context";
import { followPicture, markEdited } from "@/lib/content/draft-text";
import { generateContent, GenerateError } from "@/lib/content/generate";
import { createShortLink } from "@/lib/links";
import { requirePracticeRole } from "@/lib/practice";
import { approveItemAsMe } from "@/lib/signoff";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type ContentState = { ok: boolean; message: string | null; /** The words exactly as they were saved. */ saved?: ContentBody };
const CREATORS = ["owner", "clinician", "marketing"] as const;
const APPROVERS = ["owner", "clinician", "marketing"] as const;

const createSchema = z.object({
  format: z.enum(["social_post", "carousel", "story", "reel", "tv_video", "leaflet", "newsletter", "gbp_post", "follow_up_email"]),
  topic: z.string().trim().min(3).max(200),
  audience: z.enum(["patients", "referring_dentists"]),
  paperSize: z.enum(["A4", "A5", "LETTER", ""]).optional().transform((v) => (v ? v : null)),
  callToAction: z.string().trim().max(160).optional().transform((v) => v || undefined),
});

export async function createContent(practiceId: string, _prev: ContentState, formData: FormData): Promise<ContentState> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  const parsed = createSchema.safeParse({
    format: formData.get("format"),
    topic: formData.get("topic"),
    audience: formData.get("audience"),
    paperSize: formData.get("paperSize") ?? "",
    callToAction: formData.get("callToAction") ?? "",
  });
  if (!parsed.success) return { ok: false, message: "Choose a format and enter a topic (3–200 characters)." };
  const mediaIds = formData.getAll("media").map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)).slice(0, 10);
  const clinicianIds = formData.getAll("clinicians").map(String).filter((v) => /^[0-9a-f-]{36}$/.test(v)).slice(0, 5);

  // Only photos this user can see AND that are confirmed-anonymised (or vault) may be used.
  if (mediaIds.length) {
    const supabase = await createClient();
    const { data } = await supabase.from("media_assets").select("id, anonymisation_status, bucket").in("id", mediaIds).eq("practice_id", practiceId);
    const ok = (data ?? []).filter((a) => a.anonymisation_status === "confirmed" || a.bucket === "clinical-vault");
    if (ok.length !== mediaIds.length) return { ok: false, message: "Only photos confirmed as anonymised can be used." };
  }

  let id: string;
  try {
    id = await generateContent({ practiceId, userId, ...parsed.data, mediaAssetIds: mediaIds, clinicianIds });
  } catch (err) {
    return { ok: false, message: err instanceof GenerateError ? err.message : `Generation failed: ${(err as Error).message}` };
  }
  redirect(`/app/${practiceId}/content/${id}`);
}

async function loadItem(practiceId: string, itemId: string): Promise<ContentItemRow | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("content_items").select(ITEM_COLUMNS).eq("id", itemId).eq("practice_id", practiceId).maybeSingle();
  return data as ContentItemRow | null;
}

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional();
const editSchema = z.object({
  body: z.string().max(60000),
  override_theme: z.enum(["on", "off"]).optional().transform((v) => v === "on"),
  color_primary: hex,
  color_accent: hex,
  color_surface: hex,
  color_text: hex,
});

export async function saveContent(practiceId: string, itemId: string, _prev: ContentState, formData: FormData): Promise<ContentState> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  const item = await loadItem(practiceId, itemId);
  if (!item) return { ok: false, message: "Not found." };
  const parsed = editSchema.safeParse({
    body: formData.get("body"),
    override_theme: formData.get("override_theme") ?? "off",
    color_primary: formData.get("color_primary") || undefined,
    color_accent: formData.get("color_accent") || undefined,
    color_surface: formData.get("color_surface") || undefined,
    color_text: formData.get("color_text") || undefined,
  });
  if (!parsed.success) return { ok: false, message: "Check the edited text and colours." };

  const { data: brand } = await createAdminClient().from("practice_brand_profiles").select("enforce_brand_theme_by_default").eq("practice_id", practiceId).single();
  let body: ContentBody;
  try {
    const raw = JSON.parse(parsed.data.body) as ContentBody;
    const spec = FORMATS[item.format as keyof typeof FORMATS];
    body = {
      ...item.body,
      title: String(raw.title ?? "").slice(0, 120),
      hook: String(raw.hook ?? "").slice(0, 160),
      caption: String(raw.caption ?? "").slice(0, spec.captionLimit || 0),
      callToAction: String(raw.callToAction ?? "").slice(0, 160),
      altText: String(raw.altText ?? "").slice(0, 300),
      hashtags: (raw.hashtags ?? []).map(String).filter((h) => /^#\w+$/.test(h)).slice(0, 10),
      frames: (raw.frames ?? []).slice(0, spec.frames?.max ?? 10).map((f, i) => ({
        heading: String(f.heading ?? "").slice(0, 90),
        body: String(f.body ?? "").slice(0, 220),
        seconds: Math.min(15, Math.max(2, Number(f.seconds) || 5)),
        imageAssetId: item.body.frames[i]?.imageAssetId ?? null,
      })),
      sections: (raw.sections ?? []).slice(0, 8).map((s) => ({ heading: String(s.heading ?? "").slice(0, 90), body: String(s.body ?? "").slice(0, 1200) })),
    };
    body = followPicture(item.format as ContentFormat, item.body, body);
  } catch {
    return { ok: false, message: "Couldn't read the edited content." };
  }

  // Theme override is per asset; the practice decides whether brand theme is enforced by default.
  const override = parsed.data.override_theme;
  const themeOverride = override
    ? { color_primary: parsed.data.color_primary, color_accent: parsed.data.color_accent, color_surface: parsed.data.color_surface, color_text: parsed.data.color_text }
    : null;
  const compliance = await runCompliance({ ...item, body });
  const { error } = await createAdminClient()
    .from("content_items")
    .update({
      body: markEdited(item.body, body, userId),
      compliance,
      compliance_passed: compliance.passed,
      override_theme: override,
      theme_override: themeOverride,
      theme_override_by: userId,
      status: "draft",
      approved_at: null,
      approved_by: null,
    })
    .eq("id", itemId);
  if (error) return { ok: false, message: "Your changes weren't saved. Try again." };
  revalidatePath(`/app/${practiceId}/content/${itemId}`);
  void brand;
  return { ok: true, message: `Saved. ${compliance.summary}`, saved: body };
}

const CHANGED = "This design has changed since you opened it. Read the new version, then approve it.";

/** Approves only the exact draft the person was looking at. `seen` is that draft's fingerprint, worked out by the database. */
export async function approveContent(practiceId: string, itemId: string, seen: string): Promise<ContentState> {
  await requirePracticeRole(practiceId, [...APPROVERS]);
  if (!/^[0-9a-f]{64}$/.test(String(seen))) return { ok: false, message: CHANGED };
  const item = await loadItem(practiceId, itemId);
  if (!item) return { ok: false, message: "Not found." };
  const compliance = await runCompliance(item);
  if (!compliance.passed) {
    await createAdminClient().from("content_items").update({ compliance, compliance_passed: false }).eq("id", itemId);
    return { ok: false, message: compliance.findings.find((f) => f.protected)?.message ?? "This has to change before it can be approved." };
  }
  // Saving the check makes the database work out the fingerprint of what is stored now.
  const { data: now } = await createAdminClient()
    .from("content_items")
    .update({ compliance, compliance_passed: true })
    .eq("id", itemId)
    .select("checked_fingerprint")
    .single();
  if (now?.checked_fingerprint !== seen) {
    revalidatePath(`/app/${practiceId}/content/${itemId}`);
    return { ok: false, message: CHANGED };
  }
  // Approval runs as the signed-in person; the database decides whether they may.
  const r = await approveItemAsMe(itemId);
  revalidatePath(`/app/${practiceId}/content/${itemId}`);
  if (!r.ok) return { ok: false, message: r.message };
  // Someone saved between the check above and the approval: take the approval back.
  const { data: done } = await createAdminClient().from("content_items").select("approved_fingerprint").eq("id", itemId).single();
  if (done?.approved_fingerprint !== seen) {
    await createAdminClient().from("content_items").update({ status: "draft" }).eq("id", itemId);
    return { ok: false, message: CHANGED };
  }
  return { ok: true, message: compliance.rating === "red" ? "Approved for download. Arc doesn't post red items." : "Approved." };
}

export async function attachLink(practiceId: string, itemId: string, _prev: ContentState, formData: FormData): Promise<ContentState> {
  const { userId } = await requirePracticeRole(practiceId, [...CREATORS]);
  const item = await loadItem(practiceId, itemId);
  if (!item) return { ok: false, message: "Not found." };
  try {
    const link = await createShortLink({ practiceId, userId, destination: String(formData.get("destination") ?? ""), label: item.topic, contentItemId: itemId, campaign: item.topic });
    await createAdminClient().from("content_items").update({ short_link_id: link.id }).eq("id", itemId);
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
  revalidatePath(`/app/${practiceId}/content/${itemId}`);
  return { ok: true, message: "Short link and QR code created." };
}

export async function archiveContent(practiceId: string, itemId: string): Promise<void> {
  await requirePracticeRole(practiceId, [...CREATORS]);
  await createAdminClient().from("content_items").update({ status: "archived" }).eq("id", itemId).eq("practice_id", practiceId);
  redirect(`/app/${practiceId}/content?archived=${itemId}`);
}

/** Undo for Archive. It always comes back as a draft, so nothing returns already approved. */
export async function restoreContent(practiceId: string, itemId: string): Promise<void> {
  await requirePracticeRole(practiceId, [...CREATORS]);
  await createAdminClient().from("content_items").update({ status: "draft" }).eq("id", itemId).eq("practice_id", practiceId).eq("status", "archived");
  revalidatePath(`/studio/${practiceId}`);
  redirect(`/app/${practiceId}/content/${itemId}`);
}
