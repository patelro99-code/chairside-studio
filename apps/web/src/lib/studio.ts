import "server-only";
import {
  isEmailFormat,
  classifyTopic,
  decideAutopilot,
  FORMATS,
  nextPostingSlots,
  parseCommand,
  parseTweak,
  platformsFor,
  slotsForSchedule,
  ukOffsetMinutes,
  weeklyTopics,
  type Category,
  type CommandPlan,
  type ContentBody,
  type ContentFormat,
} from "@chairside/content";
import { ITEM_COLUMNS, runCompliance, type ContentItemRow } from "@/lib/content/context";
import { followPicture, markEdited, pictureAlt } from "@/lib/content/draft-text";
import { draftBody, generateContent } from "@/lib/content/generate";
import { createShortLink } from "@/lib/links";
import { approvedCaption, approveItemAsMe, approveItemByAutopilot } from "@/lib/signoff";
import { schedulePost } from "@/lib/social";
import { hasAccess } from "@/lib/ai-spend";
import { kitError, syncKitStatus } from "@/lib/kits";
import { ensureIllustrative, illustrativeIds } from "@/lib/arc-library";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * The AI Command Orchestrator: one plain-English request → a gallery of
 * on-brand, compliance-checked assets. Service role; callers authorise first.
 */

const SCHEDULABLE: ContentFormat[] = ["social_post", "carousel", "story"];

interface PhotoRow {
  id: string;
  title: string | null;
  tags: string[];
  anonymisation_status: string;
  bucket: string;
}

/** Photos the practice may use: confirmed-anonymised standard photos (never unreviewed ones unless attached). */
async function choosePhotos(practiceId: string, plan: CommandPlan, attached: string[], userId: string | null): Promise<string[]> {
  const db = createAdminClient();
  if (attached.length) {
    const { data } = await db.from("media_assets").select("id").eq("practice_id", practiceId).in("id", attached).is("deleted_at", null).eq("status", "ready");
    return (data ?? []).map((r) => r.id);
  }
  if (plan.photos === "none") return [];
  const { data } = await db
    .from("media_assets")
    .select("id, title, tags, anonymisation_status, bucket")
    .eq("practice_id", practiceId)
    .eq("status", "ready")
    .eq("bucket", "clinical-media")
    .eq("anonymisation_status", "confirmed")
    .eq("illustrative", false)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(40);
  const rows = (data ?? []) as PhotoRow[];
  if (plan.everyday || !plan.matched) {
    // A post about the practice shows the practice, or no photo: never a stock treatment picture.
    const own = rows.filter((r) => r.tags?.includes("team_lifestyle"));
    return (own.length ? own : plan.photos === "latest" ? rows : []).slice(0, 4).map((r) => r.id);
  }
  const matching = rows.filter((r) => r.tags?.includes(plan.category) || classifyTopic(r.title) === plan.category);
  if (matching.length) return matching.slice(0, 6).map((r) => r.id);
  if (plan.photos === "latest" && rows.length) return rows.slice(0, 4).map((r) => r.id);
  // No suitable practice photos: use Arc's own illustrative photography (never before/after).
  const { data: brand } = await db.from("practice_brand_profiles").select("color_primary, color_accent").eq("practice_id", practiceId).maybeSingle();
  return ensureIllustrative({ practiceId, userId, category: plan.category, want: 3, brand: brand ? { primary: brand.color_primary, accent: brand.color_accent } : undefined });
}

export async function runCommand(p: { practiceId: string; userId: string | null; prompt: string; origin: "user" | "chip" | "autopilot_weekly"; attachedAssetIds: string[]; subject?: { category: Category; topic: string } }): Promise<{ commandId: string; plan: CommandPlan; itemIds: string[] }> {
  // The weekly pack already knows its subject, so it isn't guessed from the wording.
  const plan: CommandPlan = { ...parseCommand(p.prompt), ...(p.subject ? { ...p.subject, everyday: null, matched: true } : {}) };
  const db = createAdminClient();
  const { data: cmd, error } = await db
    .from("studio_commands")
    .insert({ practice_id: p.practiceId, user_id: p.userId, origin: p.origin, prompt: p.prompt.slice(0, 1000), plan, attached_asset_ids: p.attachedAssetIds })
    .select("id")
    .single();
  if (error || !cmd) throw new Error(error?.message ?? "Couldn't start");

  try {
    const [photos, { data: clinicians }, { data: brand }, { data: queued }] = await Promise.all([
      choosePhotos(p.practiceId, plan, p.attachedAssetIds, p.userId),
      db.from("practice_clinicians").select("id").eq("practice_id", p.practiceId).eq("active", true),
      db.from("practice_brand_profiles").select("website_url").eq("practice_id", p.practiceId).single(),
      db.from("scheduled_posts").select("scheduled_for").eq("practice_id", p.practiceId).eq("status", "queued"),
    ]);
    let linkId: string | null = null;
    if (plan.wantsQr && brand?.website_url) {
      linkId = await createShortLink({ practiceId: p.practiceId, userId: p.userId ?? "", destination: brand.website_url, label: plan.topic, campaign: plan.topic })
        .then((l) => l.id)
        .catch(() => null);
    }
    const socialCount = plan.deliverables.filter((d) => SCHEDULABLE.includes(d.format)).reduce((a, d) => a + d.count, 0);
    const now = new Date();
    const slots = plan.schedule
      ? slotsForSchedule(plan.schedule, socialCount, now, ukOffsetMinutes)
      : nextPostingSlots(now, (queued ?? []).map((q) => new Date(q.scheduled_for)), socialCount);
    const illustrative = await illustrativeIds(photos);
    let slot = 0;
    let photoCursor = 0;
    const itemIds: string[] = [];

    for (const d of plan.deliverables) {
      for (let k = 0; k < d.count; k++) {
        const needsTwo = (d.format === "carousel" || d.format === "tv_video") && photos.length >= 2 && !illustrative.size;
        const media = isEmailFormat(d.format) || !photos.length ? [] : needsTwo ? [photos[photoCursor % photos.length], photos[(photoCursor + 1) % photos.length]] : [photos[photoCursor % photos.length]];
        photoCursor += media.length || 0;
        const id = await generateContent({
          practiceId: p.practiceId,
          userId: p.userId,
          format: d.format,
          topic: plan.topic,
          // Unmatched requests carry no category, so the writer says it can't rather than guess one.
          category: plan.matched && !plan.everyday ? plan.category : undefined,
          audience: plan.audience,
          paperSize: d.format === "leaflet" ? d.paperSize ?? "A5" : null,
          mediaAssetIds: media,
          clinicianIds: (clinicians ?? []).map((c) => c.id),
          origin: "command",
          aesthetic: plan.aesthetic,
          commandId: cmd.id,
          plannedFor: SCHEDULABLE.includes(d.format) ? (slots[slot++] ?? null) : null,
          shortLinkId: ["leaflet", "tv_video", "newsletter", "follow_up_email", "gbp_post"].includes(d.format) ? linkId : null,
          seed: `${cmd.id}:${d.format}:${k}`,
        });
        itemIds.push(id);
      }
    }
    await db.from("studio_commands").update({ status: "done", item_ids: itemIds }).eq("id", cmd.id);
    return { commandId: cmd.id, plan, itemIds };
  } catch (err) {
    await db.from("studio_commands").update({ status: "failed", error: (err as Error).message.slice(0, 300) }).eq("id", cmd.id);
    throw err;
  }
}

async function loadItem(practiceId: string, itemId: string): Promise<ContentItemRow | null> {
  const { data } = await createAdminClient().from("content_items").select(ITEM_COLUMNS).eq("id", itemId).eq("practice_id", practiceId).maybeSingle();
  return data as ContentItemRow | null;
}

const firstSentence = (s: string) => (s.match(/^.*?[.!?](\s|$)/)?.[0] ?? s).trim();

export async function tweakItem(practiceId: string, itemId: string, prompt: string, userId: string | null = null): Promise<string> {
  const item = await loadItem(practiceId, itemId);
  if (!item) throw new Error("Design not found.");
  const t = parseTweak(prompt);
  const db = createAdminClient();
  let body: ContentBody = structuredClone(item.body);
  let media = [...item.media_asset_ids];
  const update: Record<string, unknown> = {};

  if (t.aesthetic) update.aesthetic = t.aesthetic;
  if (t.colour) {
    update.override_theme = true;
    update.theme_override = { ...(item.theme_override ?? {}), color_primary: t.colour };
    update.theme_override_by = userId;
  }
  if (t.removePhoto) media = [];
  if (t.swapPhoto) {
    const { data } = await db
      .from("media_assets")
      .select("id, title, tags")
      .eq("practice_id", practiceId)
      .eq("anonymisation_status", "confirmed")
      .eq("status", "ready")
      .is("deleted_at", null)
      .not("id", "in", `(${media.length ? media.join(",") : "00000000-0000-0000-0000-000000000000"})`)
      .order("created_at", { ascending: false })
      .limit(20);
    const cat = item.category ?? classifyTopic(item.topic);
    const pick = (data ?? []).find((r) => (r.tags as string[])?.includes(cat) || classifyTopic(r.title) === cat) ?? data?.[0];
    if (!pick) throw new Error("No other confirmed photos yet. Add some in Settings → Photos.");
    media = [pick.id, ...media.slice(1)].slice(0, Math.max(1, media.length));
  }
  if (t.shorter) {
    body.frames = body.frames.map((f) => ({ ...f, body: firstSentence(f.body) }));
    body.sections = body.sections.map((s) => ({ ...s, body: s.body.split(/(?<=[.!?])\s+/).slice(0, 2).join(" ") }));
    body.caption = body.caption.split("\n\n").slice(0, 2).join("\n\n");
  }
  if (t.headline) {
    body.title = t.headline;
    if (body.frames[0]) body.frames[0].heading = t.headline;
    body.hook = t.headline;
  }
  if (t.callToAction) {
    body.callToAction = t.callToAction;
    const last = body.frames.at(-1);
    if (last) last.body = t.callToAction;
  }
  if (t.regenerate) {
    const { data: practice } = await db.from("practices").select("name").eq("id", practiceId).single();
    const { data: brand } = await db.from("practice_brand_profiles").select("tone_of_voice").eq("practice_id", practiceId).single();
    const fresh = await draftBody({
      format: item.format as ContentFormat,
      topic: item.topic,
      category: item.category ?? undefined,
      audience: item.audience as "patients" | "referring_dentists",
      practiceName: practice!.name,
      voice: (brand?.tone_of_voice ?? {}) as Record<string, unknown>,
      seed: `${itemId}:${Date.now()}`,
      hasPhoto: media.length > 0,
      practiceId,
      userId,
    });
    body = fresh.body;
    update.engine = fresh.engine;
    update.citations = fresh.citations;
  }
  if (t.regenerate && item.format === "social_post") body = { ...body, altText: pictureAlt("social_post", body) };
  else if (!t.regenerate) body = followPicture(item.format as ContentFormat, item.body, body);
  body.frames = body.frames.map((f, i) => ({ ...f, imageAssetId: media.length ? media[i % media.length] : null }));

  const compliance = await runCompliance({ ...item, body, media_asset_ids: media });
  await db
    .from("content_items")
    .update({ ...update, body: t.regenerate ? body : markEdited(item.body, body, userId), media_asset_ids: media, compliance, compliance_passed: compliance.passed, status: "draft", approved_at: null, approved_by: null })
    .eq("id", itemId);
  return `Done: ${t.understood.join(", ")}.`;
}

export interface ApproveResult {
  ok: boolean;
  message: string;
  /** Photos that still need a one-tap "this is anonymous" confirmation. */
  photosToConfirm?: string[];
  /** Edited in Canva/Adobe: a clinician must confirm the disclosures are still visible. */
  confirmDisclosures?: boolean;
  /** A one-time setup gap (GDC numbers / NHS status) blocking every asset. */
  setupGap?: "clinicians" | "details";
  /** A legal notice needs a decision: edit, switch wording, or the owner signs. */
  notice?: boolean;
}

/** Approve as the signed-in person (or, with userId null, as autopilot), then schedule social formats. */
export async function approveAndSchedule(practiceId: string, itemId: string, userId: string | null): Promise<ApproveResult> {
  const item = await loadItem(practiceId, itemId);
  if (!item) return { ok: false, message: "Design not found." };
  const db = createAdminClient();
  if (item.case_id) {
    const { consentCheck } = await import("@/lib/consent");
    const blocked = await consentCheck(item.case_id, item.format);
    if (blocked) return { ok: false, message: blocked };
  }
  if (item.media_asset_ids.length) {
    const { data: assets } = await db.from("media_assets").select("id, bucket, anonymisation_status").in("id", item.media_asset_ids);
    const pending = (assets ?? []).filter((a) => a.bucket === "clinical-media" && a.anonymisation_status !== "confirmed").map((a) => a.id);
    if (pending.length) return { ok: false, message: "Confirm the photo shows nothing identifying first.", photosToConfirm: pending };
  }
  if (item.edited_via && !item.edited_disclosure_confirmed) {
    return { ok: false, message: "Edited outside Arc: check the GDC disclosure line is still visible.", confirmDisclosures: true };
  }
  const compliance = await runCompliance(item);
  if (!compliance.passed) {
    await db.from("content_items").update({ compliance, compliance_passed: false }).eq("id", itemId);
    return { ok: false, message: compliance.findings.find((f) => f.severity === "block")?.message ?? "A compliance check needs attention." };
  }
  await db.from("content_items").update({ compliance, compliance_passed: true }).eq("id", itemId);
  const approved = userId ? await approveItemAsMe(itemId) : await approveItemByAutopilot(itemId);
  if (!approved.ok) {
    const rules = compliance.findings.filter((f) => f.rating !== "green").map((f) => f.rule);
    if (approved.notice && rules.length && rules.every((r) => r === "uk.gdc_number" || r === "uk.nhs_status")) {
      return { ok: false, message: rules.includes("uk.nhs_status") ? "Add your NHS/private status once, then approve." : "Add your clinicians' GDC numbers once, then approve.", setupGap: rules.includes("uk.nhs_status") ? "details" : "clinicians" };
    }
    return { ok: false, message: approved.message, notice: approved.notice };
  }
  const syncKit = async () => {
    if (item.kit_id) await syncKitStatus(item.kit_id, userId).catch(() => null);
  };

  const format = item.format as ContentFormat;
  if (compliance.rating === "red") {
    await syncKit();
    return { ok: true, message: "Approved for download. Arc doesn't post red items for you." };
  }
  if (!SCHEDULABLE.includes(format)) {
    await syncKit();
    return { ok: true, message: format === "leaflet" ? "Approved. Download the print-ready PDF." : isEmailFormat(format) ? "Approved. Download the email HTML." : format === "gbp_post" ? "Approved. Copy the post into Google Business Profile." : "Approved. Download it for your screen or socials." };
  }
  const { data: practice } = await db.from("practices").select("name").eq("id", practiceId).single();
  const { data: queued } = await db.from("scheduled_posts").select("scheduled_for").eq("practice_id", practiceId).eq("status", "queued");
  const when = item.planned_for && new Date(item.planned_for).getTime() > Date.now() + 5 * 60_000 ? new Date(item.planned_for) : nextPostingSlots(new Date(), (queued ?? []).map((q) => new Date(q.scheduled_for)), 1)[0];
  const platforms = platformsFor(format).filter((x) => x === "instagram" || x === "facebook");
  const caption = approvedCaption({ body: item.body, compliance }, FORMATS[format].captionLimit || 2200);
  try {
    await schedulePost({ practiceId, practiceName: practice!.name, userId: userId ?? "", itemId, platforms, caption, scheduledFor: when });
  } catch (err) {
    await syncKit();
    return { ok: true, message: `Approved, but scheduling failed: ${(err as Error).message}` };
  }
  await syncKit();
  return { ok: true, message: `Approved and scheduled for ${when.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}.` };
}

/** Green, and nothing in it needs a named approver. */
export const isGreenAndPlain = (c: unknown) => {
  const x = c as { rating?: string; signoff?: unknown[] } | null;
  return x?.rating === "green" && Array.isArray(x.signoff) && x.signoff.length === 0;
};

/** Weekly goodwill pack (Autopilot). Full-autopilot practices get green, non-clinical items approved and scheduled. */
export async function runWeeklyPack(practiceId: string): Promise<string> {
  const db = createAdminClient();
  const { data: practice } = await db.from("practices").select("autopilot_mode").eq("id", practiceId).single();
  // The weekly pack is a non-clinical topic kit: it counts against the weekly cap and respects pause.
  const { data: kitId, error: kitErr } = await db.rpc("start_campaign_kit", { p_practice_id: practiceId, p_case_id: null, p_title: "Weekly pack", p_formats: ["social_post", "story", "tv_video"], p_origin: "weekly", p_topic: null });
  if (kitErr || !kitId) throw new Error(kitError(kitErr?.message ?? "").message);
  const { data: recent } = await db.from("content_items").select("category").eq("practice_id", practiceId).order("created_at", { ascending: false }).limit(20);
  const recentCats = [...new Set((recent ?? []).map((r) => r.category).filter(Boolean))] as Category[];
  const topics = weeklyTopics(new Date(), recentCats.slice(0, 2).reverse());
  const ids: string[] = [];
  let commandId = "";
  for (const [i, t] of topics.entries()) {
    const prompt = i === 0 ? `A post, a story and a waiting-room TV slide about ${t.topic}` : `A post about ${t.topic}`;
    const r = await runCommand({ practiceId, userId: null, prompt, origin: "autopilot_weekly", attachedAssetIds: [], subject: t });
    ids.push(...r.itemIds);
    commandId ||= r.commandId;
  }
  await db.from("practices").update({ autopilot_last_weekly_at: new Date().toISOString() }).eq("id", practiceId);
  await db.from("content_items").update({ kit_id: kitId }).in("id", ids);
  const { data: made } = await db.from("content_items").select("compliance_passed, compliance").in("id", ids);
  await db
    .from("campaign_kits")
    .update({
      status: "ready_for_review",
      generated_at: new Date().toISOString(),
      compliance_summary: { total: made?.length ?? 0, passed: (made ?? []).filter((m) => m.compliance_passed).length, needs_revision: (made ?? []).filter((m) => !m.compliance_passed).length, needs_clinician_signoff: (made ?? []).filter((m) => m.compliance_passed && !isGreenAndPlain(m.compliance)).length },
    })
    .eq("id", kitId);

  if (practice?.autopilot_mode === "full") {
    const { data: items } = await db.from("content_items").select("id, compliance_passed, compliance, media_asset_ids").in("id", ids);
    for (const it of items ?? []) {
      // Anything showing a patient photo is clinical: a clinician always approves those.
      if (it.media_asset_ids.length) continue;
      const decision = decideAutopilot({ mode: "full", syntheticSample: false, facesDetected: 0 /* only confirmed photos are used */, compliancePassed: it.compliance_passed, greenAndNonClinical: isGreenAndPlain(it.compliance), socialConnected: true });
      if (decision.autoApprove) await approveAndSchedule(practiceId, it.id, null).catch(() => null);
    }
  }
  await syncKitStatus(kitId as string, null);
  return commandId;
}

export async function runAllWeeklyPacks(): Promise<number> {
  const { data } = await createAdminClient()
    .from("practices")
    .select("id, autopilot_last_weekly_at")
    .eq("autopilot_weekly", true);
  let n = 0;
  for (const p of data ?? []) {
    if (p.autopilot_last_weekly_at && Date.now() - Date.parse(p.autopilot_last_weekly_at) < 6 * 86400_000) continue;
    if (!(await hasAccess(p.id))) continue; // trial or pilot over: no background work, no AI spend
    await runWeeklyPack(p.id).catch((e) => console.error("weekly pack failed", p.id, (e as Error).message));
    n++;
  }
  return n;
}
