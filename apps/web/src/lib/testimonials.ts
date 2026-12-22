import "server-only";
import { checkCompliance, cleanLabels, composeLabels, type Region } from "@chairside/content";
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
  const { practice, brand } = await loadPracticeBits(practiceId);
  const labels = composeLabels(cleanLabels((brand as { label_settings?: unknown } | null)?.label_settings), {
    practiceName: practice.name,
    region: practice.region ?? "global",
    nhsStatus: practice.nhs_status,
    registrations: [],
    patientImage: true,
    beforeAfter: false,
    price: false,
    illustrative: false,
    aiMade: false,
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
    disclosure: labels,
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

/**
 * Words shown or spoken in the clip editor. The footage stays on the person's computer, so Arc can't hold a
 * draft for signing: flagged wording has to change. `needsClinician` = clinical claims or offers.
 */
export function checkClipWords(text: string, region: Region, patient: boolean): { issues: string[]; needsClinician: boolean } {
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
    enforcement: "signoff",
  });
  // A patient speaking on their own video, with consent and a genuineness statement on record, isn't an invented review.
  const own = new Set(["all.invented_review", "uk.testimonial", "global.no_rules"]);
  const issues = r.findings.filter((f) => f.rule === "global.no_rules" ? false : !(patient && own.has(f.rule))).map((f) => [f.message, f.fix].filter(Boolean).join(" "));
  return { issues, needsClinician: r.signoff.length > 0 };
}
