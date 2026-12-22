import "server-only";
import {
  CASE_TYPES,
  canGenerate,
  gbpPostPayload,
  KIT_TOPIC,
  planKit,
  reelPlan,
  shapeForKit,
  treatmentForCase,
  type CaseType,
  type Category,
  type ComplianceResult,
  type KitDeliverable,
} from "@chairside/content";
import { campaignLink, ensureLandingDraft } from "@/lib/enquiries";
import { shortUrlFor } from "@/lib/links";

const LINKED_FORMATS = ["leaflet", "tv_video", "newsletter", "follow_up_email", "gbp_post"];
import { hasAccess } from "@/lib/ai-spend";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateContent } from "./content/generate";

/**
 * Campaign kits (Sprint 8 · Phase 4). A kit is the whole format suite for one consented case
 * (or one non-clinical topic): carousel, Reel, Story, Business Profile post, newsletter spotlight,
 * follow-up email, waiting-room TV and an A5 flyer. Creation goes through start_campaign_kit(), which
 * enforces pause → weekly cap → consent atomically. Clinical kits are never auto-approved.
 */

export const CATEGORY_FOR: Record<CaseType, Category> = {
  bonding: "bonding",
  full_arch: "implants",
  invisalign: "orthodontics",
  hygiene: "hygiene",
  team_lifestyle: "preventive",
  unclassified: "preventive",
};

export type KitStartError = "paused" | "cap_reached" | "consent" | "not_ready" | "error";

export interface KitResult {
  ok: boolean;
  kitId?: string;
  code?: KitStartError;
  message: string;
}

/** Parse the stable prefix start_campaign_kit puts on its errors. */
export function kitError(message: string): { code: KitStartError; message: string } {
  const m = /^(paused|cap_reached|consent|not_ready):\s*(.*)$/s.exec(message.trim());
  return m ? { code: m[1] as KitStartError, message: m[2] } : { code: "error", message: "Couldn't start the campaign." };
}

interface CaseRow {
  id: string;
  practice_id: string;
  case_type: CaseType;
  status: string;
  consent_status: "missing" | "recorded" | "not_required" | "revoked" | "expired";
  before_asset_ids: string[];
  after_asset_ids: string[];
  other_asset_ids: string[];
  title: string | null;
}

/** Media for one deliverable: the locked pair where before/after is allowed, otherwise the best single photo. */
export function mediaFor(d: KitDeliverable, c: Pick<CaseRow, "before_asset_ids" | "after_asset_ids" | "other_asset_ids">): string[] {
  if (["newsletter", "follow_up_email"].includes(d.format)) return [];
  if (d.beforeAfter && c.before_asset_ids[0] && c.after_asset_ids[0]) return [c.before_asset_ids[0], c.after_asset_ids[0]];
  const single = c.after_asset_ids[0] ?? c.other_asset_ids[0] ?? null;
  return single ? [single] : [];
}

export async function generateKitForCase(caseId: string): Promise<KitResult> {
  const db = createAdminClient();
  const { data } = await db.from("clinical_cases").select("id, practice_id, case_type, status, consent_status, before_asset_ids, after_asset_ids, other_asset_ids, title").eq("id", caseId).maybeSingle();
  const c = data as CaseRow | null;
  if (!c) return { ok: false, code: "not_ready", message: "Case not found." };
  // App-side gate first (clear message); the database checks again atomically.
  const gate = canGenerate({ caseType: c.case_type, consent: c.consent_status, status: c.status as never });
  if (!gate.ok) return { ok: false, code: c.status === "needs_consent" ? "consent" : "not_ready", message: gate.reason };

  const plan = planKit({ caseType: c.case_type, paired: c.before_asset_ids.length > 0 && c.after_asset_ids.length > 0 });
  const label = CASE_TYPES[c.case_type].label;
  const { data: kitId, error } = await db.rpc("start_campaign_kit", {
    p_practice_id: c.practice_id,
    p_case_id: c.id,
    p_title: plan.some((d) => d.beforeAfter) ? `${label}: patient case` : label,
    p_formats: plan.map((d) => d.format),
    p_origin: "case",
    p_topic: KIT_TOPIC[c.case_type],
  });
  if (error || !kitId) {
    const e = kitError(error?.message ?? "");
    return { ok: false, code: e.code, message: e.message };
  }
  try {
    await buildKit(kitId as string, c, plan);
    return { ok: true, kitId: kitId as string, message: "Campaign ready for review." };
  } catch (err) {
    await db.from("campaign_kits").update({ status: "failed", error: (err as Error).message.slice(0, 300) }).eq("id", kitId);
    await db.from("clinical_cases").update({ status: "ready" }).eq("id", c.id).eq("status", "generating");
    return { ok: false, kitId: kitId as string, code: "error", message: "Generating the campaign failed; it can be retried." };
  }
}

async function buildKit(kitId: string, c: CaseRow, plan: KitDeliverable[]) {
  const db = createAdminClient();
  const [{ data: clinicians }, { data: brand }, { data: video }] = await Promise.all([
    db.from("practice_clinicians").select("id").eq("practice_id", c.practice_id).eq("active", true),
    db.from("practice_brand_profiles").select("website_url").eq("practice_id", c.practice_id).single(),
    db.from("media_videos").select("id").eq("case_id", c.id).eq("status", "ready").limit(1).maybeSingle(),
  ]);
  const clinicianIds = (clinicians ?? []).map((x) => x.id);
  const category = CATEGORY_FOR[c.case_type];
  // One tagged link per linked format, so each scan or click is credited to the format that carried it.
  // Links point at the practice's approved treatment page when there is one, else its website.
  const treatment = treatmentForCase(c.case_type);
  await ensureLandingDraft(c.practice_id, treatment, kitId).catch(() => undefined);
  const links = new Map<string, { id: string; slug: string } | null>();
  const linkFor = async (format: string) => {
    if (!LINKED_FORMATS.includes(format)) return null;
    if (!links.has(format)) {
      const l = await campaignLink({
        practiceId: c.practice_id,
        treatment,
        format,
        kitId,
        hookAngle: "case_spotlight",
        speakerRole: "practice",
        label: `${CASE_TYPES[c.case_type].label} campaign (${format.replace("_", " ")})`,
        fallbackUrl: brand?.website_url ?? null,
      });
      links.set(format, l);
    }
    return links.get(format)?.id ?? null;
  };

  const items: Array<{ id: string; format: string; compliance: ComplianceResult; body: { caption: string; frames: Array<{ heading: string; body: string; seconds?: number }> } }> = [];
  for (const d of plan) {
    const media = mediaFor(d, c);
    const id = await generateContent({
      practiceId: c.practice_id,
      userId: null,
      format: d.format,
      topic: KIT_TOPIC[c.case_type],
      category,
      audience: "patients",
      paperSize: d.paperSize ?? null,
      mediaAssetIds: media,
      clinicianIds,
      origin: "autopilot",
      seed: `${kitId}:${d.format}`,
      kitId,
      caseId: c.id,
      beforeAfter: d.beforeAfter && media.length === 2,
      shortLinkId: await linkFor(d.format),
      shape: (body) => shapeForKit(body, d, c.case_type),
    });
    const { data: row } = await db.from("content_items").select("id, format, compliance, body").eq("id", id).single();
    items.push(row as (typeof items)[number]);
  }

  const summary = {
    total: items.length,
    passed: items.filter((i) => i.compliance.passed).length,
    needs_revision: items.filter((i) => i.compliance.status === "needs_revision" || !i.compliance.passed).length,
    needs_clinician_signoff: items.filter((i) => i.compliance.status === "needs_clinician_signoff").length,
  };
  const gbp = items.find((i) => i.format === "gbp_post");
  const reel = items.find((i) => i.format === "reel");
  const disclosure = gbp?.compliance.disclosures?.join(" · ") ?? "";
  const gbpSlug = links.get("gbp_post")?.slug;
  const payloads = {
    gbp_post: gbp ? gbpPostPayload({ summary: gbp.body.caption, disclosure, ctaUrl: gbpSlug ? shortUrlFor(gbpSlug) : (brand?.website_url ?? null) }) : null,
    reel_plan: reel
      ? reelPlan({ frames: reel.body.frames, before: c.before_asset_ids, after: c.after_asset_ids, others: c.other_asset_ids, videoId: video?.id ?? null, disclosure: reel.compliance.disclosures?.join(" · ") ?? "" })
      : null,
  };
  await db.from("campaign_kits").update({ status: "ready_for_review", compliance_summary: summary, payloads, generated_at: new Date().toISOString() }).eq("id", kitId);
  await db.from("clinical_cases").update({ status: "generated" }).eq("id", c.id);
}

/**
 * Keep the kit's status in step with its designs: all approved → approved (by the clinician who
 * approved last; the database refuses non-clinicians for clinical kits), every social design
 * scheduled → scheduled.
 */
export async function syncKitStatus(kitId: string, userId: string | null): Promise<string | null> {
  const db = createAdminClient();
  const { data: kit } = await db.from("campaign_kits").select("id, status, is_clinical").eq("id", kitId).maybeSingle();
  if (!kit || !["ready_for_review", "approved"].includes(kit.status)) return kit?.status ?? null;
  const { data: items } = await db.from("content_items").select("id, format, status").eq("kit_id", kitId);
  const live = (items ?? []).filter((i) => i.status !== "dismissed");
  if (!live.length || !live.every((i) => i.status === "approved")) return kit.status;
  let status = kit.status;
  if (kit.status === "ready_for_review") {
    if (kit.is_clinical && !userId) return kit.status;
    const { error } = await db.from("campaign_kits").update({ status: "approved", approved_via: userId ? "clinician" : "autopilot", approved_by: userId }).eq("id", kitId);
    if (error) return kit.status; // e.g. a clinical campaign approved by someone who isn't an owner or clinician
    status = "approved";
  }
  const social = live.filter((i) => ["carousel", "story", "reel", "social_post"].includes(i.format)).map((i) => i.id);
  if (social.length) {
    const { data: posts } = await db.from("scheduled_posts").select("content_item_id").in("content_item_id", social).in("status", ["queued", "published"]);
    const scheduled = new Set((posts ?? []).map((p) => p.content_item_id));
    if (social.every((id) => scheduled.has(id))) {
      await db.from("campaign_kits").update({ status: "scheduled" }).eq("id", kitId);
      status = "scheduled";
    }
  }
  return status;
}

/** Cases that became ready but couldn't start a kit (cap reached, paused) are retried by the poll. */
export async function generatePendingKits(limit = 10): Promise<number> {
  const db = createAdminClient();
  const { data } = await db.from("clinical_cases").select("id, practice_id").eq("status", "ready").order("updated_at").limit(limit * 3);
  let started = 0;
  for (const c of data ?? []) {
    if (started >= limit) break;
    if (!(await hasAccess(c.practice_id))) continue;
    const q = (await db.rpc("case_quota", { p_practice_id: c.practice_id })).data as { remaining: number; paused: boolean } | null;
    if (!q || q.paused || q.remaining <= 0) continue;
    const r = await generateKitForCase(c.id);
    if (r.ok) started++;
  }
  return started;
}
