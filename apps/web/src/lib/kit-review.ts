import "server-only";
import { createZip, type ZipEntry } from "@chairside/media";
import { framesFor, gbpPostPayload, planPack, safeName, type ReelPlan, type ComplianceResult, type ConsentChannel, type ContentFormat, type PackItem } from "@chairside/content";
import { consentChannels, consentCheck } from "@/lib/consent";
import { ITEM_COLUMNS, type ContentItemRow } from "@/lib/content/context";
import { framePng, frameSvgs, leafletPdf, newsletterHtml } from "@/lib/content/output";
import { readEditedFrame } from "@/lib/editors";
import { syncKitStatus } from "@/lib/kits";
import { shortUrlFor } from "@/lib/links";
import { approvedCaption, exportBlock } from "@/lib/signoff";
import { approveAndSchedule, type ApproveResult } from "@/lib/studio";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Practice Studio review (Sprint 8 · Phase 5): approve a whole kit, build its download pack.
 * Every design still goes through approveAndSchedule, so photo-anonymity confirmation, external-edit
 * disclosure checks, compliance re-runs and scheduling are exactly as for single designs.
 */

export interface KitRow {
  id: string;
  practice_id: string;
  case_id: string | null;
  title: string;
  status: string;
  is_clinical: boolean;
  payloads: { gbp_post?: unknown; reel_plan?: unknown };
  compliance_summary: Record<string, number>;
  created_at: string;
  consent_blocked_at?: string | null;
}

export const KIT_COLUMNS = "id, practice_id, case_id, title, status, is_clinical, payloads, compliance_summary, created_at, consent_blocked_at";

export async function loadKit(practiceId: string, kitId: string): Promise<{ kit: KitRow; items: ContentItemRow[] } | null> {
  const db = createAdminClient();
  const { data: kit } = await db.from("campaign_kits").select(KIT_COLUMNS).eq("id", kitId).eq("practice_id", practiceId).maybeSingle();
  if (!kit) return null;
  const { data: items } = await db.from("content_items").select(ITEM_COLUMNS).eq("kit_id", kitId).order("created_at");
  return { kit: kit as KitRow, items: (items ?? []) as ContentItemRow[] };
}

export interface KitApproveResult {
  ok: boolean;
  message: string;
  approved: number;
  skipped: Array<{ id: string; format: string; reason: string }>;
  photosToConfirm?: string[];
  confirmDisclosures?: string[];
  setupGap?: ApproveResult["setupGap"];
  kitStatus?: string | null;
}

/** Approve every design that can be approved; report the rest. Stops early on a one-time gate. */
export async function approveKit(practiceId: string, kitId: string, userId: string): Promise<KitApproveResult> {
  const loaded = await loadKit(practiceId, kitId);
  if (!loaded) return { ok: false, message: "Campaign not found.", approved: 0, skipped: [] };
  const { kit, items } = loaded;
  if (!["ready_for_review", "approved"].includes(kit.status)) return { ok: false, message: `This campaign is ${kit.status.replace(/_/g, " ")}.`, approved: 0, skipped: [] };
  if (kit.consent_blocked_at) return { ok: false, message: "This campaign is blocked because the patient's consent was withdrawn or has expired.", approved: 0, skipped: [] };

  let approved = 0;
  const skipped: KitApproveResult["skipped"] = [];
  const photos = new Set<string>();
  const disclosures: string[] = [];
  for (const item of items) {
    if (item.status === "approved" || item.status === "dismissed" || item.status === "archived") continue;
    const r = await approveAndSchedule(practiceId, item.id, userId);
    if (r.ok) {
      approved++;
      continue;
    }
    if (r.setupGap) return { ok: false, message: r.message, approved, skipped, setupGap: r.setupGap };
    r.photosToConfirm?.forEach((p) => photos.add(p));
    if (r.confirmDisclosures) disclosures.push(item.id);
    skipped.push({ id: item.id, format: item.format, reason: r.message });
  }
  const kitStatus = await syncKitStatus(kitId, userId);
  if (photos.size || disclosures.length) {
    return { ok: false, message: photos.size ? "Confirm the photos show nothing identifying, then approve." : "Some designs were edited outside Arc: confirm the disclosure line is visible.", approved, skipped, photosToConfirm: [...photos], confirmDisclosures: disclosures, kitStatus };
  }
  const why = skipped.length === 1 ? ` ${skipped[0].reason}` : "";
  const left = skipped.length ? ` ${skipped.length} still need${skipped.length === 1 ? "s" : ""} attention.${why}` : "";
  return { ok: approved > 0 || !skipped.length, message: approved ? `Approved ${approved} design${approved === 1 ? "" : "s"}; social posts are scheduled.${left}` : `Nothing new to approve.${left}`, approved, skipped, kitStatus };
}

/** The kit's stored payloads were written at generation time, so refill them with the approved words. */
function currentGbp(stored: unknown, item: ContentItemRow) {
  const p = (stored ?? {}) as { callToAction?: { url?: string }; media?: unknown };
  const c = item.compliance as ComplianceResult;
  return { ...gbpPostPayload({ summary: item.body.caption, disclosure: c.disclosures?.join(" · ") ?? "", ctaUrl: p.callToAction?.url ?? null }), ...(p.media ? { media: p.media } : {}) };
}
function currentReel(stored: unknown, item: ContentItemRow) {
  const p = stored as ReelPlan;
  const c = item.compliance as ComplianceResult;
  const frames = item.body.frames ?? [];
  const cards = p.shots?.filter((s) => s.source.kind === "card").length ?? 0;
  let card = 0;
  let n = 0;
  const shots = (p.shots ?? []).map((s) => {
    if (s.source.kind === "card") return { ...s, caption: frames.slice(-cards)[card++]?.heading ?? "" };
    if (s.source.kind === "photo" && s.source.motion === "split_reveal") return s;
    return { ...s, caption: frames[n++]?.heading ?? "" };
  });
  return { ...p, shots, disclosure: c.disclosures?.join(" · ") ?? "" };
}

/** Build the kit's ZIP: planPack decides what's allowed; renders are the same as single downloads. */
export async function buildKitPack(practiceId: string, kitId: string): Promise<{ ok: true; filename: string; bytes: Buffer } | { ok: false; message: string }> {
  const loaded = await loadKit(practiceId, kitId);
  if (!loaded) return { ok: false, message: "Campaign not found." };
  const { kit, items } = loaded;
  const packItems: PackItem[] = await Promise.all(items.map(async (i) => ({
    exportBlock: i.status === "approved" ? await exportBlock(practiceId, i.id) : null,
    id: i.id,
    format: i.format as ContentFormat,
    status: i.status,
    compliancePassed: i.compliance_passed,
    complianceStatus: (i.compliance as ComplianceResult).status ?? null,
    frames: i.edited_export_paths?.length || framesFor(i.format as ContentFormat, i.body).length,
    paperSize: i.paper_size,
    disclosures: (i.compliance as ComplianceResult).disclosures ?? [],
    title: i.body.title || i.topic,
  })));
  // Consent: the whole case must still be consented, and only covered channels go in the pack.
  let channels: ConsentChannel[] | undefined;
  if (kit.case_id && kit.is_clinical) {
    const blocked = await consentCheck(kit.case_id, null);
    if (blocked) return { ok: false, message: blocked };
    channels = await consentChannels(kit.case_id);
  }
  const plan = planPack({ title: kit.title, status: kit.status, isClinical: kit.is_clinical, payloads: kit.payloads ?? {}, consentBlocked: Boolean(kit.consent_blocked_at) }, packItems, channels);
  if (!plan.allowed) return { ok: false, message: plan.reason ?? "Nothing to download yet." };

  const db = createAdminClient();
  const byId = new Map(items.map((i) => [i.id, i]));
  const shortUrl = async (i: ContentItemRow) => {
    if (!i.short_link_id) return null;
    const { data } = await db.from("short_links").select("slug").eq("id", i.short_link_id).maybeSingle();
    return data?.slug ? shortUrlFor(data.slug) : null;
  };
  const svgCache = new Map<string, string[]>();
  const entries: ZipEntry[] = [{ path: "README.txt", data: plan.readme }];
  for (const f of plan.files) {
    const item = byId.get(f.itemId)!;
    if (f.kind === "frame_png") {
      // A design finished in Canva/Adobe ships its edited pages; otherwise the Arc render.
      const edited = item.edited_export_paths?.length ? await readEditedFrame(item, f.frame ?? 0) : null;
      if (edited) {
        entries.push({ path: f.path, data: edited.bytes });
        continue;
      }
      if (!svgCache.has(item.id)) svgCache.set(item.id, await frameSvgs(item, await shortUrl(item)));
      const svg = svgCache.get(item.id)![f.frame ?? 0];
      if (svg) entries.push({ path: f.path, data: await framePng(svg) });
    } else if (f.kind === "leaflet_pdf") {
      entries.push({ path: f.path, data: await leafletPdf(item, await shortUrl(item)) });
    } else if (f.kind === "email_html") {
      entries.push({ path: f.path, data: await newsletterHtml(item, await shortUrl(item), null) });
    } else if (f.kind === "caption_txt") {
      entries.push({ path: f.path, data: approvedCaption(item, 5000) });
    } else if (f.kind === "gbp_json") {
      entries.push({ path: f.path, data: JSON.stringify(currentGbp(kit.payloads.gbp_post, item), null, 2) });
    } else if (f.kind === "reel_json") {
      entries.push({ path: f.path, data: JSON.stringify(currentReel(kit.payloads.reel_plan, item), null, 2) });
    }
  }
  return { ok: true, filename: `${safeName(kit.title)}.zip`, bytes: createZip(entries) };
}

/**
 * Campaign colour: one accent applied to every design in the campaign, or cleared back to the Brand
 * Kit. Written to the campaign and its designs only, never to practice_brand_profiles, and always
 * with the actor (the database stamps the time). The compliance band ignores it (see resolveTheme).
 */
export async function setKitTheme(practiceId: string, kitId: string, accent: string | null, userId: string): Promise<{ ok: boolean; message: string; updated: number }> {
  const colour = accent?.trim() ?? null;
  if (colour !== null && !/^#[0-9a-f]{6}$/i.test(colour)) return { ok: false, message: "Pick a colour like #0F4C5C.", updated: 0 };
  const loaded = await loadKit(practiceId, kitId);
  if (!loaded) return { ok: false, message: "Campaign not found.", updated: 0 };
  const db = createAdminClient();
  const hex = colour?.toUpperCase() ?? null;
  const { error } = await db.from("campaign_kits").update({ theme_override: hex ? { color_primary: hex } : null, theme_override_by: userId }).eq("id", kitId).eq("practice_id", practiceId);
  if (error) return { ok: false, message: "Couldn't save the campaign colour.", updated: 0 };
  let updated = 0;
  let kept = 0;
  for (const item of loaded.items) {
    if (item.status === "archived" || item.status === "dismissed") continue;
    // Approved (and possibly scheduled) designs keep the look that was signed off.
    if (item.status === "approved") {
      kept++;
      continue;
    }
    const rest = { ...(item.theme_override ?? {}) } as Record<string, string | undefined>;
    delete rest.color_primary;
    const next = hex ? { ...rest, color_primary: hex } : Object.keys(rest).length ? rest : null;
    const changed = JSON.stringify(next) !== JSON.stringify(item.theme_override ?? null);
    if (!changed) continue;
    const { error: e } = await db.from("content_items").update({ theme_override: next, override_theme: next !== null, theme_override_by: userId }).eq("id", item.id);
    if (!e) updated++;
  }
  const keptNote = kept ? ` ${kept} approved design${kept === 1 ? " keeps its" : "s keep their"} signed-off look.` : "";
  return { ok: true, message: (hex ? `Campaign colour applied to ${updated} design${updated === 1 ? "" : "s"}. Compliance text stays in your Brand Kit colours.` : "Back to your Brand Kit colours.") + keptNote, updated };
}
