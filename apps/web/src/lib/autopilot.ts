import "server-only";
import { AUTOPILOT_BUNDLE, decideAutopilot, LIBRARY, nextPostingSlots, type Category, type Platform } from "@chairside/content";
import { runCompliance, ITEM_COLUMNS, type ContentItemRow } from "@/lib/content/context";
import { generateContent } from "@/lib/content/generate";
import { createShortLink } from "@/lib/links";
import { detectFaces } from "@/lib/media/face-check";
import { readAsset } from "@/lib/media/process";
import { approvedCaption, approveItemByAutopilot } from "@/lib/signoff";
import { ayrshareConfigured, schedulePost } from "@/lib/social";
import { isGreenAndPlain } from "@/lib/studio";
import { createAdminClient } from "@/lib/supabase/admin";

const TOPIC: Record<Category, string> = {
  implants: "Dental implants: what to expect",
  bonding: "Composite bonding explained",
  whitening: "Professional teeth whitening",
  hygiene: "Healthy gums and hygiene visits",
  orthodontics: "Straightening teeth with aligners or braces",
  preventive: "Everyday care for healthy teeth",
};

/**
 * Turns one processed photo into a feed card: social post, story, waiting-room
 * TV slide and an A5 leaflet with QR, compliance-checked. Then applies the
 * practice's Autopilot Mode. Service role; callers authorise first (or are the
 * watch-folder job).
 */
export async function runAutopilotForAsset(p: { practiceId: string; assetId: string; source: "watch_folder" | "upload" | "sandbox"; category: Category; userId: string | null }) {
  const db = createAdminClient();
  const [{ data: practice }, { data: clinicians }, { data: brand }, { data: asset }] = await Promise.all([
    db.from("practices").select("name, autopilot_mode").eq("id", p.practiceId).single(),
    db.from("practice_clinicians").select("id").eq("practice_id", p.practiceId).eq("active", true),
    db.from("practice_brand_profiles").select("website_url").eq("practice_id", p.practiceId).single(),
    db.from("media_assets").select("id, bucket, source, title").eq("id", p.assetId).single(),
  ]);
  if (!practice || !asset) throw new Error("Practice or photo not found");

  // Automated face check on the processed photo (live with AWS; null otherwise).
  const synthetic = asset.source === "sandbox";
  let faces: number | null = null;
  if (!synthetic && asset.bucket === "clinical-media") {
    const img = await readAsset(p.assetId, "original");
    if (img) {
      const fc = await detectFaces(img.bytes, p.practiceId);
      faces = fc.faces;
      await db.from("media_assets").update({ face_check: fc }).eq("id", p.assetId);
    }
  }

  const { data: batch, error } = await db
    .from("autopilot_batches")
    .insert({ practice_id: p.practiceId, asset_id: p.assetId, category: p.category, source: p.source })
    .select("id")
    .single();
  if (error || !batch) throw new Error(error?.message ?? "Couldn't create feed card");

  const clinicianIds = (clinicians ?? []).map((c) => c.id);
  let linkId: string | null = null;
  if (brand?.website_url) {
    try {
      linkId = (await createShortLink({ practiceId: p.practiceId, userId: p.userId ?? "", destination: brand.website_url, label: LIBRARY[p.category].label, campaign: `autopilot-${p.category}` })).id;
    } catch {
      linkId = null;
    }
  }

  const ids: string[] = [];
  for (const format of AUTOPILOT_BUNDLE) {
    const id = await generateContent({
      practiceId: p.practiceId,
      userId: p.userId,
      format,
      topic: TOPIC[p.category],
      category: p.category,
      audience: "patients",
      paperSize: format === "leaflet" ? "A5" : null,
      mediaAssetIds: [p.assetId],
      clinicianIds,
      origin: "autopilot",
      batchId: batch.id,
      seed: `${batch.id}:${format}`,
    });
    if (linkId && (format === "leaflet" || format === "tv_video")) {
      await db.from("content_items").update({ short_link_id: linkId }).eq("id", id);
    }
    ids.push(id);
  }

  const { data: items } = await db.from("content_items").select("compliance_passed, compliance").in("id", ids);
  const { data: social } = await db.from("practice_social").select("platforms").eq("practice_id", p.practiceId).maybeSingle();
  const decision = decideAutopilot({
    mode: practice.autopilot_mode as "one_tap" | "full",
    syntheticSample: synthetic,
    facesDetected: faces,
    compliancePassed: (items ?? []).every((i) => i.compliance_passed),
    greenAndNonClinical: (items ?? []).every((i) => isGreenAndPlain(i.compliance)),
    socialConnected: ayrshareConfigured() && (social?.platforms?.length ?? 0) > 0,
  });

  // Clinical photos always need a clinician's approval; only team/lifestyle photos may auto-approve.
  const { data: tagged } = await db.from("media_assets").select("tags").eq("id", p.assetId).single();
  const clinicalPhoto = !(tagged?.tags ?? []).includes("team_lifestyle");
  if (decision.autoApprove && !clinicalPhoto) {
    await approveBatchInternal(p.practiceId, batch.id, { confirmAnonymised: decision.autoConfirmAnonymised });
    await db.from("autopilot_batches").update({ reason: decision.reason }).eq("id", batch.id);
  } else {
    await db.from("autopilot_batches").update({ status: practice.autopilot_mode === "full" ? "held" : "ready", reason: decision.reason }).eq("id", batch.id);
  }
  return batch.id;
}

/** Autopilot only: confirms the photo, approves green, non-clinical designs and schedules the social ones in the next open slots. */
export async function approveBatchInternal(practiceId: string, batchId: string, opts: { confirmAnonymised: boolean }) {
  const db = createAdminClient();
  const { data: batch } = await db.from("autopilot_batches").select("id, asset_id, status").eq("id", batchId).eq("practice_id", practiceId).single();
  if (!batch || ["approved", "scheduled", "dismissed"].includes(batch.status)) return { approved: 0, scheduled: 0 };

  if (batch.asset_id && opts.confirmAnonymised) {
    await db
      .from("media_assets")
      .update({ anonymisation_status: "confirmed", anonymised_by: null, anonymised_at: new Date().toISOString() })
      .eq("id", batch.asset_id)
      .eq("bucket", "clinical-media");
  }

  const { data } = await db.from("content_items").select(ITEM_COLUMNS).eq("autopilot_batch_id", batchId);
  const items = (data ?? []) as ContentItemRow[];
  let approved = 0;
  const toSchedule: ContentItemRow[] = [];
  for (const item of items) {
    const compliance = await runCompliance(item);
    if (!compliance.passed) {
      await db.from("content_items").update({ compliance, compliance_passed: false }).eq("id", item.id);
      continue;
    }
    await db.from("content_items").update({ compliance, compliance_passed: true }).eq("id", item.id);
    if (!(await approveItemByAutopilot(item.id)).ok) continue;
    approved++;
    if (item.format === "social_post" || item.format === "story") toSchedule.push({ ...item, compliance });
  }

  const { data: practice } = await db.from("practices").select("name").eq("id", practiceId).single();
  const { data: upcoming } = await db.from("scheduled_posts").select("scheduled_for").eq("practice_id", practiceId).eq("status", "queued");
  const slots = nextPostingSlots(new Date(), (upcoming ?? []).map((u) => new Date(u.scheduled_for)), toSchedule.length);
  let scheduled = 0;
  for (const [i, item] of toSchedule.entries()) {
    const platforms: Platform[] = item.format === "story" ? ["instagram", "facebook"] : ["instagram", "facebook"];
    const caption = approvedCaption(item);
    try {
      await schedulePost({ practiceId, practiceName: practice!.name, userId: "", itemId: item.id, platforms, caption, scheduledFor: slots[i] });
      scheduled++;
    } catch (err) {
      console.error("autopilot schedule failed", (err as Error).message);
    }
  }

  await db
    .from("autopilot_batches")
    .update({ status: scheduled > 0 ? "scheduled" : approved > 0 ? "approved" : "held", decided_at: new Date().toISOString(), decided_by: null })
    .eq("id", batchId);
  return { approved, scheduled };
}
