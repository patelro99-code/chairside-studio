import "server-only";
import {
  type Aesthetic,
  aestheticFor,
  type Category,
  checkCompliance,
  cleanLabels,
  composeLabels,
  draftText,
  FORMATS,
  framesFor,
  resolveTheme,
  tooLongFor,
  withFitCheck,
  type BrandTokens,
  type ComplianceResult,
  type ContentBody,
  type ContentFormat,
  type Region,
  type ResolvedTheme,
  type ThemeOverride,
} from "@chairside/content";
import { illustrativeIds } from "@/lib/arc-library";
import { readBestImage } from "@/lib/polish";
import { createAdminClient } from "@/lib/supabase/admin";

export interface ContentItemRow {
  aesthetic: Aesthetic | null;
  category: Category | null;
  origin: string;
  command_id: string | null;
  planned_for: string | null;
  autopilot_batch_id: string | null;
  edited_export_paths: string[];
  edited_via: "canva" | "adobe_express" | null;
  edited_disclosure_confirmed: boolean;
  case_id: string | null;
  kit_id: string | null;
  id: string;
  practice_id: string;
  format: string;
  paper_size: string | null;
  topic: string;
  audience: string;
  region: Region;
  engine: string;
  body: ContentBody;
  citations: unknown[];
  compliance: ComplianceResult;
  compliance_passed: boolean;
  override_theme: boolean;
  theme_override: ThemeOverride | null;
  media_asset_ids: string[];
  clinician_ids: string[];
  short_link_id: string | null;
  status: string;
  approved_at: string | null;
  created_at: string;
}

export const ITEM_COLUMNS =
  "id, practice_id, format, paper_size, topic, audience, region, engine, body, citations, compliance, compliance_passed, override_theme, theme_override, media_asset_ids, clinician_ids, short_link_id, status, approved_at, created_at, aesthetic, category, origin, command_id, planned_for, autopilot_batch_id, edited_export_paths, edited_via, edited_disclosure_confirmed, case_id, kit_id";

export interface RenderContext {
  practiceName: string;
  theme: ResolvedTheme;
  disclosure: string;
  logo: { bytes: Buffer; contentType: string } | null;
  images: Array<{ bytes: Buffer; contentType: string }>;
  shortUrl: string | null;
  watermark: { text: string; position: "bottom_border" | "top_border" } | null;
  /** Arc library / AI images are in use: never laid out as a before/after split. */
  illustrative: boolean;
}

/** Brand + practice + clinicians for an item. Service role; caller must have authorised. */
export async function loadPracticeBits(practiceId: string) {
  const db = createAdminClient();
  const [{ data: practice }, { data: brand }, { data: clinicians }] = await Promise.all([
    db.from("practices").select("name, nhs_status, region, locale").eq("id", practiceId).single(),
    db.from("practice_brand_profiles").select("*").eq("practice_id", practiceId).single(),
    db.from("practice_clinicians").select("id, display_name, registration_number, specialist_list, active").eq("practice_id", practiceId),
  ]);
  return { practice: practice!, brand: brand!, clinicians: clinicians ?? [] };
}

export async function runCompliance(
  item: Pick<ContentItemRow, "practice_id" | "region" | "body" | "media_asset_ids" | "clinician_ids"> & Partial<Pick<ContentItemRow, "case_id" | "format" | "aesthetic" | "short_link_id" | "edited_via" | "edited_export_paths">> & { before_after?: boolean },
): Promise<ComplianceResult> {
  const db = createAdminClient();
  // Case kits: consent and "treatment promotion" come from the case, before/after from the locked pair.
  let caseConsent: boolean | null = null;
  let treatment = false;
  let beforeAfter = item.before_after ?? null;
  let unaltered: boolean | undefined;
  if (item.case_id) {
    const { data: c } = await db.from("clinical_cases").select("is_clinical, consent_status, before_asset_ids, after_asset_ids").eq("id", item.case_id).maybeSingle();
    if (c) {
      treatment = c.is_clinical;
      caseConsent = c.consent_status === "recorded" || !c.is_clinical;
      const pair = [...c.before_asset_ids, ...c.after_asset_ids];
      if (beforeAfter === null) beforeAfter = c.is_clinical && item.media_asset_ids.filter((id) => pair.includes(id)).length >= 2;
    }
  }
  const { practice, brand, clinicians } = await loadPracticeBits(item.practice_id);
  const illus = await illustrativeIds(item.media_asset_ids);
  let patientMedia = item.media_asset_ids.filter((id) => !illus.has(id));
  const named = clinicians.filter((c) => item.clinician_ids.includes(c.id));
  let identifiable = false;
  let consent = true;
  if (item.media_asset_ids.length) {
    const { data: assets } = await db.from("media_assets").select("id, bucket, tags, anonymisation_status, vault_patient_id").in("id", item.media_asset_ids);
    // Team and practice photos show no patient (same rule as the database).
    const team = new Set((assets ?? []).filter((a) => a.bucket === "clinical-media" && (a.tags as string[] | null)?.includes("team_lifestyle")).map((a) => a.id as string));
    patientMedia = patientMedia.filter((id) => !team.has(id));
    for (const a of assets ?? []) {
      if (a.bucket === "clinical-vault") {
        identifiable = true;
        const { data: p } = await db.from("vault_patients").select("consent_recorded_at").eq("id", a.vault_patient_id).maybeSingle();
        if (!p?.consent_recorded_at) consent = false;
      }
    }
  }
  if (illus.size) beforeAfter = false;
  if (beforeAfter && item.media_asset_ids.length) {
    // Before/after must be the clinical-lock originals (rendering uses framed-only derivatives for those).
    const { data: locks } = await db.from("media_assets").select("clinical_lock").in("id", item.media_asset_ids.slice(0, 2));
    unaltered = (locks ?? []).length > 0 && (locks ?? []).every((a) => a.clinical_lock);
  }
  // A before/after finished in another editor may have been retouched: Arc can't tell, so it can't be used.
  const editedOutside = Boolean(item.edited_via || item.edited_export_paths?.length);
  if (beforeAfter && editedOutside) unaltered = false;
  // Everything the public will read, including the practice's own label line and watermark.
  const labels = cleanLabels((brand as { label_settings?: unknown } | null)?.label_settings);
  const wm = brand as { watermark_enabled?: boolean; watermark_text?: string | null } | null;
  const text = [draftText(item.body), labels.custom, wm?.watermark_enabled ? wm.watermark_text : null].filter(Boolean).join("\n");
  const result = checkCompliance(text, {
    region: ((practice.region as Region | null) ?? "global"),
    practiceName: practice.name,
    nhsStatus: practice.nhs_status,
    clinicians: named.map((c) => ({ name: c.display_name, registration: c.registration_number, specialistList: c.specialist_list })),
    usesPatientImage: patientMedia.length > 0,
    illustrativeImages: illus.size > 0,
    isBeforeAfter: beforeAfter ?? /\bbefore\b.*\bafter\b/i.test(text),
    identifiableImage: identifiable,
    consentRecorded: consent && caseConsent !== false,
    treatmentContent: treatment,
    beforeAfterUnaltered: unaltered,
    mentionsPrice: /[£€$]\s?\d|\bprice|\bcost/i.test(text),
    editedOutside,
    enforcement: "signoff",
  });
  // Pictures only: every word has to fit at a readable size. A design finished elsewhere is drawn there, not here.
  const format = item.format as ContentFormat | undefined;
  if (!format || !FORMATS[format]?.width || !FORMATS[format].height || editedOutside) return result;
  const look = item.aesthetic ?? aestheticFor((brand as { style_preset?: string } | null)?.style_preset ?? "");
  const frames = framesFor(format, item.body);
  const tooLong = frames.flatMap((f, i) =>
    tooLongFor(f, {
      format,
      aesthetic: look,
      hasImage: item.media_asset_ids.length > 0,
      hasQr: format === "tv_video" && Boolean(item.short_link_id) && i === frames.length - 1,
      hasLogo: Boolean((brand as { logo_primary_path?: string | null } | null)?.logo_primary_path),
    }),
  );
  return withFitCheck(result, [...new Set(tooLong)]);
}

export async function buildRenderContext(item: ContentItemRow, shortUrl: string | null): Promise<RenderContext> {
  const { practice, brand, clinicians } = await loadPracticeBits(item.practice_id);
  const theme = resolveTheme(brand as BrandTokens, item.theme_override, item.override_theme);
  const db = createAdminClient();
  let logo: RenderContext["logo"] = null;
  if (brand.logo_primary_path) {
    const { data } = await db.storage.from("brand-assets").download(brand.logo_primary_path);
    if (data) logo = { bytes: Buffer.from(await data.arrayBuffer()), contentType: data.type || "image/png" };
  }
  const images: RenderContext["images"] = [];
  for (const id of item.media_asset_ids.slice(0, 10)) {
    // Polished copy when one is current; locked before/after photos only ever have framed copies.
    const f = await readBestImage(id);
    if (f) images.push(f);
  }
  const b = brand as { watermark_enabled?: boolean; watermark_text?: string | null; watermark_position?: "bottom_border" | "top_border" };
  const watermark = b.watermark_enabled ? { text: b.watermark_text?.trim() || practice.name, position: b.watermark_position ?? "bottom_border" } : null;
  const illustrative = (await illustrativeIds(item.media_asset_ids)).size > 0;
  const facts = item.compliance.facts ?? { patientImage: false, beforeAfter: false, price: false, illustrative };
  const disclosure = composeLabels(cleanLabels((brand as { label_settings?: unknown }).label_settings), {
    practiceName: practice.name,
    region: practice.region ?? "global",
    nhsStatus: practice.nhs_status,
    registrations: clinicians.filter((c) => item.clinician_ids.includes(c.id)).map((c) => ({ name: c.display_name, registration: c.registration_number })),
    patientImage: facts.patientImage,
    beforeAfter: facts.beforeAfter,
    price: facts.price,
    illustrative: facts.illustrative || illustrative,
    aiMade: item.engine !== "extractive" || illustrative,
  }).join(" · ");
  return { practiceName: practice.name, theme, disclosure, logo, images, shortUrl, watermark, illustrative };
}

export const dataUrl = (f: { bytes: Buffer; contentType: string }) => `data:${f.contentType};base64,${f.bytes.toString("base64")}`;
