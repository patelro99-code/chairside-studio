"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { UnsafeUrlError, type SocialNetwork } from "@chairside/brand";
import { importBrandFromWebsite } from "@/lib/brand/fetch-site";
import { logoPalette } from "@/lib/brand/logo-palette";
import { brandFormSchema, fallbacksFor } from "@/lib/brand/profile";
import { requirePracticeRole } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";

export type BrandActionState = { ok: boolean; message: string | null };

const BRAND_EDITORS = ["owner", "marketing"] as const;

// ---------------------------------------------------------------------------
// Practice details (owners)
// ---------------------------------------------------------------------------

const detailsSchema = z.object({
  name: z.string().trim().min(2).max(200),
  contact_email: z.email().max(320),
  nhs_status: z.enum(["nhs", "mixed", "private"]),
});

export async function saveDetails(practiceId: string, _prev: BrandActionState, formData: FormData): Promise<BrandActionState> {
  await requirePracticeRole(practiceId, ["owner"]);
  const parsed = detailsSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, message: "Check the name, contact email and NHS status." };
  const supabase = await createClient();
  const { error } = await supabase.from("practices").update(parsed.data).eq("id", practiceId);
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/app/${practiceId}`, "layout");
  return { ok: true, message: "Practice details saved." };
}

// ---------------------------------------------------------------------------
// Automated brand import (owners and marketing)
// ---------------------------------------------------------------------------

const importSchema = z.object({
  website_url: z.string().trim().max(500).optional().transform((v) => v || null),
  instagram: z.string().trim().max(120).optional(),
  facebook: z.string().trim().max(120).optional(),
  tiktok: z.string().trim().max(120).optional(),
  linkedin: z.string().trim().max(120).optional(),
});

export async function importBrand(practiceId: string, _prev: BrandActionState, formData: FormData): Promise<BrandActionState> {
  const { practice } = await requirePracticeRole(practiceId, [...BRAND_EDITORS]);
  const parsed = importSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, message: "Check the website address and handles." };
  const d = parsed.data;
  const handles: Partial<Record<SocialNetwork, string>> = {
    instagram: d.instagram,
    facebook: d.facebook,
    tiktok: d.tiktok,
    linkedin: d.linkedin,
  };

  const supabase = await createClient();
  const { data: current } = await supabase
    .from("practice_brand_profiles")
    .select("logo_primary_path")
    .eq("practice_id", practiceId)
    .single();

  // Colours from an already-uploaded logo strengthen the palette.
  let extraLogoColors: Awaited<ReturnType<typeof logoPalette>> = [];
  if (current?.logo_primary_path) {
    const { data: blob } = await supabase.storage.from("brand-assets").download(current.logo_primary_path);
    if (blob) extraLogoColors = await logoPalette(new Uint8Array(await blob.arrayBuffer())).catch(() => []);
  }

  let result;
  try {
    result = await importBrandFromWebsite({ websiteUrl: d.website_url, handles, locale: practice.locale, extraLogoColors });
  } catch (err) {
    const msg = err instanceof UnsafeUrlError ? err.message : "We couldn't read that website. Check the address, or set your brand manually.";
    return { ok: false, message: msg };
  }
  const s = result.suggestion;

  // Store the website's logo if the practice hasn't uploaded one.
  let logoPath = current?.logo_primary_path ?? null;
  if (!logoPath && result.logo) {
    const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg" }[result.logo.contentType];
    if (ext) {
      const path = `${practiceId}/logo-primary-${Date.now()}.${ext}`;
      const { error } = await supabase.storage
        .from("brand-assets")
        .upload(path, result.logo.bytes, { contentType: result.logo.contentType, upsert: false });
      if (!error) logoPath = path;
    }
  }

  const heading = fallbacksFor(s.heading_font);
  const body = fallbacksFor(s.body_font);
  const { error } = await supabase
    .from("practice_brand_profiles")
    .update({
      color_primary: s.palette.primary,
      color_secondary: s.palette.secondary,
      color_accent: s.palette.accent,
      color_surface: s.palette.surface,
      color_text: s.palette.text,
      heading_font: s.heading_font,
      heading_font_web_fallback: heading.web,
      heading_font_print_fallback: heading.print,
      body_font: s.body_font,
      body_font_web_fallback: body.web,
      body_font_print_fallback: body.print,
      style_preset: s.style_preset,
      tone_of_voice: {
        formality: s.tone_of_voice.formality,
        reading_age: s.tone_of_voice.reading_age,
        person: s.tone_of_voice.person,
        spelling: practice.locale === "en-GB" ? s.tone_of_voice.spelling : practice.locale,
        do: s.tone_of_voice.do,
        avoid: s.tone_of_voice.avoid,
      },
      sample_copy: s.sample_copy || null,
      website_url: result.finalUrl || null,
      social_handles: s.social_handles,
      logo_primary_path: logoPath,
      source: "extracted",
      extracted_at: new Date().toISOString(),
      extraction_report: {
        confidence: s.confidence,
        notes: s.notes,
        warnings: result.warnings,
        logo_source: result.logo?.sourceUrl ?? null,
        logo_candidates: s.logo_candidates.map((l) => l.url),
      },
      approved_at: null,
      approved_by: null,
    })
    .eq("practice_id", practiceId);
  if (error) return { ok: false, message: error.message };

  redirect(`/app/${practiceId}/brand?imported=1`);
}

// ---------------------------------------------------------------------------
// Brand Kit editor (owners and marketing)
// ---------------------------------------------------------------------------

export async function saveBrand(practiceId: string, _prev: BrandActionState, formData: FormData): Promise<BrandActionState> {
  const { userId } = await requirePracticeRole(practiceId, [...BRAND_EDITORS]);
  const parsed = brandFormSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    return { ok: false, message: parsed.error.issues[0]?.message ?? "Please check the highlighted fields." };
  }
  const d = parsed.data;
  const approve = formData.get("intent") === "approve";
  const heading = fallbacksFor(d.heading_font);
  const body = fallbacksFor(d.body_font);
  const handles = Object.fromEntries(
    (["instagram", "facebook", "tiktok", "linkedin"] as const)
      .filter((k) => d[k])
      .map((k) => [k, ["instagram", "tiktok"].includes(k) && !d[k]!.startsWith("@") ? `@${d[k]}` : d[k]!]),
  );

  const supabase = await createClient();
  const { error } = await supabase
    .from("practice_brand_profiles")
    .update({
      color_primary: d.color_primary,
      color_secondary: d.color_secondary,
      color_accent: d.color_accent,
      color_surface: d.color_surface,
      color_text: d.color_text,
      heading_font: d.heading_font,
      heading_font_web_fallback: heading.web,
      heading_font_print_fallback: heading.print,
      body_font: d.body_font,
      body_font_web_fallback: body.web,
      body_font_print_fallback: body.print,
      style_preset: d.style_preset,
      tone_of_voice: {
        formality: d.formality,
        person: d.person,
        spelling: d.spelling,
        reading_age: d.reading_age,
        do: d.tone_do,
        avoid: d.tone_avoid,
      },
      website_url: d.website_url,
      social_handles: handles,
      enforce_brand_theme_by_default: d.enforce_brand_theme_by_default,
      watermark_enabled: d.watermark_enabled,
      watermark_text: d.watermark_text,
      watermark_position: d.watermark_position,
      source: "manual",
      approved_at: approve ? new Date().toISOString() : null,
      approved_by: approve ? userId : null,
    })
    .eq("practice_id", practiceId);
  if (error) return { ok: false, message: error.message };

  revalidatePath(`/app/${practiceId}`, "layout");
  return { ok: true, message: approve ? "Brand Kit approved. Every new asset will use it." : "Saved as a draft." };
}

// ---------------------------------------------------------------------------
// Logos (uploaded straight to Storage by the browser, then recorded here)
// ---------------------------------------------------------------------------

const logoSchema = z.object({
  slot: z.enum(["primary", "light", "dark", "icon"]),
  path: z.string().regex(/^[0-9a-f-]{36}\/logo-(primary|light|dark|icon)-\d+\.(png|jpg|webp|svg)$/),
});

export async function setLogo(practiceId: string, input: z.infer<typeof logoSchema>): Promise<BrandActionState> {
  await requirePracticeRole(practiceId, [...BRAND_EDITORS]);
  const parsed = logoSchema.safeParse(input);
  if (!parsed.success || !parsed.data.path.startsWith(`${practiceId}/`) || !parsed.data.path.includes(`logo-${parsed.data.slot}-`)) {
    return { ok: false, message: "Invalid logo upload." };
  }
  const supabase = await createClient();
  const column = `logo_${parsed.data.slot}_path` as const;
  const { error } = await supabase
    .from("practice_brand_profiles")
    .update({ [column]: parsed.data.path, approved_at: null, approved_by: null })
    .eq("practice_id", practiceId);
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/app/${practiceId}/brand`);
  return { ok: true, message: "Logo saved. Review and re-approve your Brand Kit." };
}

/** Suggest palette colours from the primary logo (does not save). */
export async function suggestFromLogo(practiceId: string): Promise<{ ok: boolean; colors: string[]; message?: string }> {
  await requirePracticeRole(practiceId, [...BRAND_EDITORS]);
  const supabase = await createClient();
  const { data } = await supabase.from("practice_brand_profiles").select("logo_primary_path").eq("practice_id", practiceId).single();
  if (!data?.logo_primary_path) return { ok: false, colors: [], message: "Upload a primary logo first." };
  const { data: blob } = await supabase.storage.from("brand-assets").download(data.logo_primary_path);
  if (!blob) return { ok: false, colors: [], message: "Couldn't read the logo." };
  const colors = await logoPalette(new Uint8Array(await blob.arrayBuffer()));
  return { ok: true, colors: colors.map((c) => c.hex) };
}

export async function finishOnboarding(practiceId: string): Promise<void> {
  await requirePracticeRole(practiceId, ["owner"]);
  const supabase = await createClient();
  await supabase.rpc("complete_onboarding", { p_practice_id: practiceId });
  revalidatePath(`/app/${practiceId}`, "layout");
  redirect(`/app/${practiceId}`);
}
