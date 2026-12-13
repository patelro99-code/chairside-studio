import "server-only";
import { checkCompliance, type Region } from "@chairside/content";
import { loadPracticeBits } from "@/lib/content/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Video studio data. Patient footage is edited in the browser and never uploaded; the server only
 * supplies the brand, the disclosure, the patient cases with consent, and records each export.
 */

export interface VideoBrand {
  practiceName: string;
  primary: string;
  accent: string;
  logoDataUrl: string | null;
  disclosure: string[];
  contact: string | null;
}

export interface TestimonialCase {
  id: string;
  label: string;
  /** Why it can't be exported to social media / in-practice screens right now (null = allowed). */
  social: string | null;
  inPractice: string | null;
}

const HEX = /^#[0-9a-f]{6}$/i;

export async function loadVideoBrand(practiceId: string): Promise<VideoBrand> {
  const { practice, brand, clinicians } = await loadPracticeBits(practiceId);
  const result = checkCompliance("Patient testimonial. Individual results vary; ask us about risks and alternatives.", {
    region: (practice.region ?? "uk") as Region,
    practiceName: practice.name,
    nhsStatus: practice.nhs_status,
    clinicians: clinicians.filter((c) => c.active).map((c) => ({ name: c.display_name, registration: c.registration_number, specialistList: c.specialist_list })),
    usesPatientImage: true,
    isBeforeAfter: false,
    identifiableImage: false,
    consentRecorded: true,
    treatmentContent: true,
    mentionsPrice: false,
  });
  let logoDataUrl: string | null = null;
  if (brand?.logo_primary_path) {
    const { data } = await createAdminClient().storage.from("brand-assets").download(brand.logo_primary_path);
    if (data && data.size < 1_500_000) logoDataUrl = `data:${data.type || "image/png"};base64,${Buffer.from(await data.arrayBuffer()).toString("base64")}`;
  }
  const website = (brand?.website_url as string | null) ?? null;
  return {
    practiceName: practice.name,
    primary: HEX.test(brand?.color_primary ?? "") ? brand.color_primary : "#0F4C5C",
    accent: HEX.test(brand?.color_accent ?? "") ? brand.color_accent : "#E0A458",
    logoDataUrl,
    disclosure: result.disclosures.length ? result.disclosures : [`${practice.name} · Individual results vary.`],
    contact: website ? website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") : null,
  };
}

const CASE_LABEL: Record<string, string> = {
  bonding: "Composite bonding",
  full_arch: "Implants (full arch)",
  invisalign: "Invisalign",
  hygiene: "Hygiene",
  unclassified: "Treatment",
};

/** Patient cases the user can see, with what their consent allows for a testimonial. Runs as the user (RLS). */
export async function loadTestimonialCases(practiceId: string): Promise<TestimonialCase[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("clinical_cases")
    .select("id, title, case_type, created_at")
    .eq("practice_id", practiceId)
    .neq("case_type", "team_lifestyle")
    .neq("status", "archived")
    .order("created_at", { ascending: false })
    .limit(40);
  const rows = data ?? [];
  const check = async (id: string, channel: string) => {
    const { data: r, error } = await supabase.rpc("testimonial_check", { p_case_id: id, p_channel: channel });
    return error ? "Couldn't check consent; try again." : ((r as string | null) ?? null);
  };
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id as string,
      label: `${(r.title as string | null)?.trim() || CASE_LABEL[r.case_type as string] || "Patient case"} · ${new Date(r.created_at as string).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`,
      social: await check(r.id as string, "social"),
      inPractice: await check(r.id as string, "in_practice"),
    })),
  );
}

/** On-screen words for a testimonial: the same GDC/ASA language checks as every design. */
export function checkTestimonialWords(text: string, region: Region = "uk"): string[] {
  const r = checkCompliance(text, {
    region,
    practiceName: "x",
    nhsStatus: "private",
    clinicians: [],
    usesPatientImage: false,
    isBeforeAfter: false,
    identifiableImage: false,
    consentRecorded: true,
    treatmentContent: false,
    mentionsPrice: false,
  });
  return r.findings.filter((f) => f.severity === "block" && !["uk.gdc_number", "uk.nhs_status", "uk.risk_balance"].includes(f.rule)).map((f) => f.message);
}

export async function recordTestimonialExport(input: { caseId: string; channel: "social" | "in_practice"; layout: string; seconds: number; sourceSha256: string; genuine: boolean }) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_testimonial_export", {
    p_case_id: input.caseId,
    p_channel: input.channel,
    p_layout: input.layout,
    p_seconds: Math.round(input.seconds * 10) / 10,
    p_source_sha256: input.sourceSha256,
    p_genuine: input.genuine,
  });
  if (error) return { ok: false as const, message: error.message };
  return { ok: true as const, id: data as string };
}
