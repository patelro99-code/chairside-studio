import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from "node:crypto";
import {
  checkCompliance,
  cleanLandingContent,
  CONTACT_WINDOWS,
  landingPageDraft,
  landingText,
  missingBeats,
  newSlug,
  TREATMENTS,
  type ComplianceResult,
  type Region,
  type HookAngle,
  type LandingContent,
  type SpeakerRole,
  type Treatment,
} from "@chairside/content";
import { z } from "zod";
import { appUrl } from "@/lib/app-url";
import { emailConfigured, sendEmail } from "@/lib/email";
import { createShortLink } from "@/lib/links";
import { plain } from "@/lib/signoff";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { masterKey } from "@/lib/vault";

// ---------------------------------------------------------------- contact sealing
// A key per practice, derived from the vault master key. The sealed blob is bound to its
// practice and enquiry, so it can't be moved to another row and still open.

function contactKey(practiceId: string): Buffer {
  return Buffer.from(hkdfSync("sha256", masterKey().key, Buffer.from("arc-enquiries"), Buffer.from(`enquiry-contacts-v1:${practiceId}`), 32));
}

export interface EnquiryContact {
  name: string;
  phone: string | null;
  email: string | null;
}

export function sealContact(practiceId: string, enquiryId: string, c: EnquiryContact): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", contactKey(practiceId), iv);
  cipher.setAAD(Buffer.from(`enquiry:${practiceId}:${enquiryId}`));
  const ct = Buffer.concat([cipher.update(JSON.stringify(c), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
}

export function openContact(practiceId: string, enquiryId: string, sealed: string): EnquiryContact | null {
  try {
    const b = Buffer.from(sealed, "base64");
    const d = createDecipheriv("aes-256-gcm", contactKey(practiceId), b.subarray(0, 12));
    d.setAAD(Buffer.from(`enquiry:${practiceId}:${enquiryId}`));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8")) as EnquiryContact;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- public submission

const phoneRe = /^[0-9 +()-]{7,20}$/;
export const enquirySchema = z
  .object({
    page: z.string().regex(/^[23456789a-km-np-z]{6,12}$/),
    via: z.string().regex(/^[23456789a-km-np-z]{5,12}$/).nullable(),
    channel: z.enum(["qr", "link"]).nullable(),
    name: z.string().trim().min(2, "Please enter your name.").max(80),
    phone: z.string().trim().max(20).refine((v) => v === "" || phoneRe.test(v), "Please check the phone number.").transform((v) => v || null),
    email: z.string().trim().max(120).refine((v) => v === "" || z.email().safeParse(v).success, "Please check the email address.").transform((v) => v || null),
    treatment: z.enum(Object.keys(TREATMENTS) as [Treatment, ...Treatment[]]),
    window: z.enum(Object.keys(CONTACT_WINDOWS) as ["morning", "afternoon", "evening", "any"]),
    existing: z.enum(["yes", "no"]),
    consent: z.literal("on", { error: "Please tick the box so the practice can contact you." }),
    company: z.string().max(0).optional(), // honeypot: real people never fill it in
  })
  .refine((v) => v.phone || v.email, { message: "Please give a phone number or an email address.", path: ["phone"] });

export type SubmitResult = { ok: true } | { ok: false; message: string };

export async function submitEnquiry(raw: Record<string, unknown>): Promise<SubmitResult> {
  if (typeof raw.company === "string" && raw.company.length > 0) return { ok: true }; // quietly drop bots
  const parsed = enquirySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Please check the form." };
  const v = parsed.data;
  const db = createAdminClient();
  const { data: page } = await db.from("landing_pages").select("practice_id, treatment").eq("slug", v.page).eq("status", "approved").maybeSingle();
  if (!page) return { ok: false, message: "This page is no longer available. Please call the practice." };
  const id = randomUUID();
  const sealed = sealContact(page.practice_id as string, id, { name: v.name, phone: v.phone, email: v.email });
  const { error } = await db.rpc("submit_enquiry", {
    p_id: id,
    p_page_slug: v.page,
    p_link_slug: v.via,
    p_channel: v.channel ?? "link",
    p_treatment: v.treatment,
    p_window: v.window,
    p_existing: v.existing === "yes",
    p_sealed: sealed,
  });
  if (error) return { ok: false, message: /too many/i.test(error.message) ? "We can't take more enquiries right now. Please call the practice." : "Something went wrong. Please call the practice." };
  await notifyPractice(page.practice_id as string, v.treatment).catch(() => undefined);
  return { ok: true };
}

/** Tell the practice's owner and clinicians. No personal details ever go in the email. */
async function notifyPractice(practiceId: string, treatment: Treatment) {
  if (!emailConfigured()) return;
  const db = createAdminClient();
  const { data: members } = await db.from("practice_members").select("user_id").eq("practice_id", practiceId).in("role", ["owner", "clinician"]);
  const url = `${appUrl()}/studio/${practiceId}/enquiries`;
  for (const m of members ?? []) {
    const { data } = await db.auth.admin.getUserById(m.user_id as string);
    const to = data.user?.email;
    if (!to) continue;
    await sendEmail({
      to,
      subject: `New enquiry: ${TREATMENTS[treatment]}`,
      text: `Someone has asked about ${TREATMENTS[treatment].toLowerCase()}. Open Arc to see their details and get in touch: ${url}`,
      html: `<p>Someone has asked about ${TREATMENTS[treatment].toLowerCase()}.</p><p><a href="${url}">Open Arc</a> to see their details and get in touch.</p>`,
    });
  }
}

// ---------------------------------------------------------------- treatment pages

export interface PracticeFacts {
  name: string;
  region: Region;
  nhs_status: "nhs" | "mixed" | "private" | null;
  public_phone: string | null;
}

export async function practiceFacts(practiceId: string): Promise<PracticeFacts> {
  const { data } = await createAdminClient().from("practices").select("name, region, nhs_status, public_phone").eq("id", practiceId).single();
  return data as PracticeFacts;
}

/** Same engine as every design, plus a suggestion if a balance beat is missing. */
export function checkLanding(content: LandingContent, p: PracticeFacts): ComplianceResult {
  const r = checkCompliance(landingText(content), {
    region: p.region,
    practiceName: p.name,
    nhsStatus: p.nhs_status,
    clinicians: [],
    usesPatientImage: false,
    isBeforeAfter: false,
    identifiableImage: false,
    consentRecorded: false,
    mentionsPrice: /£\s?\d|\bfrom \d/i.test(landingText(content)),
    treatmentContent: true,
    enforcement: "signoff",
  });
  const missing = missingBeats(content);
  if (missing.length) {
    r.findings.push({
      rule: "arc.landing_beats",
      severity: "warn",
      rating: "green",
      category: "balance",
      message: `Suggestion: patients often look for ${missing.join(", ")}.`,
      fix: "Add a line on it if it suits your page.",
    });
  }
  return r;
}

export async function createLandingDraft(practiceId: string, userId: string, treatment: Treatment, kitId: string | null = null): Promise<string> {
  const p = await practiceFacts(practiceId);
  const content = landingPageDraft({ treatment, practiceName: p.name, nhsStatus: p.nhs_status });
  const compliance = checkLanding(content, p);
  const db = createAdminClient();
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await db
      .from("landing_pages")
      .insert({ practice_id: practiceId, slug: newSlug(8), treatment, kit_id: kitId, content, compliance, compliance_passed: compliance.passed, created_by: userId || null })
      .select("id")
      .single();
    if (data) return data.id as string;
    if (!error?.message.includes("duplicate")) throw new Error(error?.message ?? "Couldn't create the page");
  }
  throw new Error("Couldn't create the page, please retry.");
}

/** For autonomous campaigns: make sure a draft exists for the treatment, so a clinician only has to approve it. */
export async function ensureLandingDraft(practiceId: string, treatment: Treatment, kitId: string | null): Promise<void> {
  if (treatment === "general") return;
  const { data } = await createAdminClient().from("landing_pages").select("id").eq("practice_id", practiceId).eq("treatment", treatment).neq("status", "archived").limit(1).maybeSingle();
  if (!data) await createLandingDraft(practiceId, "", treatment, kitId);
}

export async function saveLandingDraft(practiceId: string, pageId: string, raw: unknown): Promise<ComplianceResult> {
  const content = cleanLandingContent(raw);
  if (!content) throw new Error("A headline and an introduction are needed.");
  const p = await practiceFacts(practiceId);
  const compliance = checkLanding(content, p);
  const { error } = await createAdminClient()
    .from("landing_pages")
    .update({ content, compliance, compliance_passed: compliance.passed, status: "draft" })
    .eq("id", pageId)
    .eq("practice_id", practiceId)
    .neq("status", "archived");
  if (error) throw new Error(error.message);
  return compliance;
}

export async function setLandingStatus(practiceId: string, pageId: string, status: "approved" | "draft" | "archived"): Promise<void> {
  const db = createAdminClient();
  const { data: row } = await db.from("landing_pages").select("content").eq("id", pageId).eq("practice_id", practiceId).single();
  if (!row) throw new Error("Page not found.");
  if (status === "approved") {
    // Re-check at approval time with the practice's current details.
    const compliance = checkLanding(row.content as LandingContent, await practiceFacts(practiceId));
    if (!compliance.passed) {
      await db.from("landing_pages").update({ compliance, compliance_passed: false }).eq("id", pageId);
      throw new Error(compliance.findings.find((f) => f.severity === "block")?.message ?? "The page needs changes first.");
    }
    await db.from("landing_pages").update({ compliance, compliance_passed: true }).eq("id", pageId);
    // Runs as the signed-in person: the database checks the role, the notice and any signature.
    const { error } = await (await createClient()).rpc("approve_landing_page", { p_page_id: pageId });
    if (error) throw new Error(plain(error.message));
    return;
  }
  const { error } = await db.from("landing_pages").update({ status }).eq("id", pageId);
  if (error) throw new Error(error.message);
}

export function landingUrl(slug: string): string {
  return `${appUrl()}/t/${slug}`;
}

/**
 * A tagged short link for one format of a campaign. It points at the practice's approved page for the
 * treatment when there is one, otherwise at the practice website, otherwise nothing.
 */
export async function campaignLink(p: {
  practiceId: string;
  treatment: Treatment;
  format: string;
  kitId?: string | null;
  hookAngle?: HookAngle | null;
  speakerRole?: SpeakerRole | null;
  label: string;
  fallbackUrl?: string | null;
}): Promise<{ id: string; slug: string } | null> {
  const db = createAdminClient();
  const { data: page } = await db
    .from("landing_pages")
    .select("slug")
    .eq("practice_id", p.practiceId)
    .eq("treatment", p.treatment)
    .eq("status", "approved")
    .order("approved_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const destination = page ? landingUrl(page.slug as string) : p.fallbackUrl;
  if (!destination) return null;
  return createShortLink({
    practiceId: p.practiceId,
    userId: "",
    destination,
    label: p.label,
    campaign: `${p.treatment}-${p.format}`,
    tags: { kitId: p.kitId ?? null, format: p.format, treatment: p.treatment, hookAngle: p.hookAngle ?? null, speakerRole: p.speakerRole ?? "practice" },
  }).catch(() => null);
}
