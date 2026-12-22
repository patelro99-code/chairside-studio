"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireSuperAdmin } from "@/lib/auth";
import { createInvitation, createPasswordReset } from "@/lib/invitations";
import { plain } from "@/lib/signoff";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export type ActionState = { ok: boolean; message: string | null; link?: string | null; practiceId?: string };

const REGION_DEFAULTS = {
  uk: { locale: "en-GB", currency: "GBP", paper_size: "A4", timezone: "Europe/London" },
  eu: { locale: "pt-PT", currency: "EUR", paper_size: "A4", timezone: "Europe/Lisbon" },
  br: { locale: "pt-BR", currency: "BRL", paper_size: "A4", timezone: "America/Sao_Paulo" },
  us: { locale: "en-US", currency: "USD", paper_size: "LETTER", timezone: "America/New_York" },
  au: { locale: "en-AU", currency: "AUD", paper_size: "A4", timezone: "Australia/Sydney" },
} as const;

const createSchema = z.object({
  name: z.string().trim().min(2).max(200),
  region: z.enum(["uk", "eu", "br", "us", "au"]),
  nhsStatus: z.enum(["nhs", "mixed", "private", ""]).transform((v) => v || null),
  ownerEmail: z.email().max(320),
  websiteUrl: z.string().trim().max(500).optional().transform((v) => v || null),
});

function slugify(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "practice";
}

export async function createPracticeWithOwner(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireSuperAdmin();
  const parsed = createSchema.safeParse({
    name: formData.get("name"),
    region: formData.get("region"),
    nhsStatus: formData.get("nhsStatus") ?? "",
    ownerEmail: formData.get("ownerEmail"),
    websiteUrl: formData.get("websiteUrl") ?? "",
  });
  if (!parsed.success) return { ok: false, message: "Check the practice name and owner email." };
  const d = parsed.data;

  if (d.region !== "uk") {
    return { ok: false, message: "Only the UK cell is live. Other regions open in Phase 3." };
  }

  const db = createAdminClient();
  let slug = slugify(d.name);
  const { data: clash } = await db.from("practices").select("id").eq("slug", slug).maybeSingle();
  if (clash) slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`;

  const { data: practice, error } = await db
    .from("practices")
    .insert({ name: d.name, slug, region: d.region, nhs_status: d.nhsStatus, created_by: admin.id, ...REGION_DEFAULTS[d.region] })
    .select("id, name")
    .single();
  if (error || !practice) return { ok: false, message: `Could not create the practice: ${error?.message}` };

  if (d.websiteUrl) {
    await db.from("practice_brand_profiles").update({ website_url: d.websiteUrl.startsWith("http") ? d.websiteUrl : `https://${d.websiteUrl}` }).eq("practice_id", practice.id);
  }

  try {
    const invite = await createInvitation({
      practiceId: practice.id,
      practiceName: practice.name,
      email: d.ownerEmail,
      role: "owner",
      invitedBy: admin.id,
      inviterName: "Arc",
    });
    revalidatePath("/admin");
    return {
      ok: true,
      practiceId: practice.id,
      link: invite.link,
      message: invite.emailed
        ? `${practice.name} created and an invitation emailed to ${d.ownerEmail}.`
        : `${practice.name} created. Email isn't set up yet, so send this one-time link to ${d.ownerEmail} yourself:`,
    };
  } catch (err) {
    return { ok: false, practiceId: practice.id, message: `Practice created, but the invitation failed: ${(err as Error).message}` };
  }
}

const inviteSchema = z.object({
  practiceId: z.uuid(),
  email: z.email().max(320),
  role: z.enum(["owner", "clinician", "marketing"]),
});

export async function adminInvite(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireSuperAdmin();
  const parsed = inviteSchema.safeParse({
    practiceId: formData.get("practiceId"),
    email: formData.get("email"),
    role: formData.get("role"),
  });
  if (!parsed.success) return { ok: false, message: "Enter a valid email and role." };
  const { data: practice } = await createAdminClient().from("practices").select("name").eq("id", parsed.data.practiceId).single();
  if (!practice) return { ok: false, message: "Practice not found." };
  try {
    const r = await createInvitation({ ...parsed.data, practiceName: practice.name, invitedBy: admin.id, inviterName: "Arc" });
    revalidatePath(`/admin/practices/${parsed.data.practiceId}`);
    return { ok: true, link: r.link, message: r.emailed ? "Invitation emailed." : "Send this one-time link yourself:" };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

export async function adminPasswordReset(_prev: ActionState, formData: FormData): Promise<ActionState> {
  await requireSuperAdmin();
  const email = z.email().safeParse(formData.get("email"));
  if (!email.success) return { ok: false, message: "Invalid email." };
  const r = await createPasswordReset(email.data);
  if (!r.emailed && !r.link) return { ok: false, message: "No account with that email." };
  return { ok: true, link: r.link, message: r.emailed ? "Reset link emailed." : "Send this one-time reset link yourself:" };
}

// ---------------------------------------------------------------------------
// Account state, pilot and AI ceiling (founder only). The state machine enforces the rules.
// ---------------------------------------------------------------------------

const billingSchema = z.object({
  practiceId: z.uuid(),
  action: z.enum(["trigger", "extend", "cancel", "pro_on", "pro_off", "start_pilot", "ceiling", "region"]),
  days: z.coerce.number().int().min(1).max(90).optional(),
  force: z.enum(["on"]).optional(),
  note: z.string().max(300).optional(),
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ceiling: z.coerce.number().min(0).max(10000).optional(),
  region: z.enum(["uk", "eu", "br", "us", "au", "global"]).optional(),
});

export async function changeBilling(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireSuperAdmin();
  const parsed = billingSchema.safeParse({
    practiceId: formData.get("practiceId"),
    action: formData.get("action"),
    days: formData.get("days") || undefined,
    force: formData.get("force") || undefined,
    note: formData.get("note") || undefined,
    startsOn: formData.get("startsOn") || undefined,
    ceiling: formData.get("ceiling") || undefined,
    region: formData.get("region") || undefined,
  });
  if (!parsed.success) return { ok: false, message: "Invalid request." };
  const { practiceId, action, days, force, note } = parsed.data;
  // These run as you, in your own session, so the database can check it really is Arc's owner.
  if (action === "start_pilot" || action === "ceiling" || action === "region") {
    if (action === "start_pilot" && !parsed.data.startsOn) return { ok: false, message: "Choose the pilot's first day." };
    if (action === "region" && !parsed.data.region) return { ok: false, message: "Choose a country." };
    const supabase = await createClient();
    const { data, error } =
      action === "start_pilot"
        ? await supabase.rpc("admin_start_pilot", { p_practice_id: practiceId, p_starts_on: parsed.data.startsOn, p_days: days ?? null })
        : action === "ceiling"
          ? await supabase.rpc("admin_set_ai_ceiling", { p_practice_id: practiceId, p_pence: parsed.data.ceiling === undefined ? null : Math.round(parsed.data.ceiling * 100) })
          : await supabase.rpc("admin_set_practice_region", { p_practice_id: practiceId, p_region: parsed.data.region });
    if (error) return { ok: false, message: plain(error.message) };
    revalidatePath(`/admin/practices/${practiceId}`);
    return {
      ok: true,
      message:
        action === "start_pilot"
          ? `Pilot on. Free until ${new Date(data as string).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" })}, country set to the UK.`
          : action === "ceiling"
            ? "AI cost ceiling saved."
            : "Country changed. Approved designs went back to draft, because different rules apply.",
    };
  }
  const { transition } = await import("@/lib/billing");
  if (action === "pro_on" || action === "pro_off") {
    // Founder grants Studio Pro (Canva / Adobe Express editing) during the pilot, no charge.
    const { createAdminClient } = await import("@/lib/supabase/admin");
    const { error } = await createAdminClient()
      .schema("billing")
      .from("practice_billing")
      .update({ plan: action === "pro_on" ? "studio_pro" : "studio", plan_changed_at: new Date().toISOString(), plan_changed_by: admin.id })
      .eq("practice_id", practiceId);
    if (error) return { ok: false, message: error.message };
    revalidatePath(`/admin/practices/${practiceId}`);
    return { ok: true, message: action === "pro_on" ? "Studio Pro switched on." : "Back to Studio." };
  }
  try {
    if (action === "trigger") await transition(practiceId, "conversion_required", "founder", { user: admin.id, note: note ?? "Free period ended by founder", force: force === "on" });
    if (action === "extend") await transition(practiceId, "pilot_active", "founder", { user: admin.id, note: note ?? "Pilot extended", extendDays: days ?? 14 });
    if (action === "cancel") await transition(practiceId, "cancelled", "founder", { user: admin.id, note: note ?? "Cancelled by founder" });
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
  revalidatePath(`/admin/practices/${practiceId}`);
  revalidatePath("/admin");
  return {
    ok: true,
    message: action === "trigger" ? "Paywall on. The practice now sees the subscription screen." : action === "extend" ? `Pilot extended by ${days ?? 14} days.` : "Practice cancelled.",
  };
}

// --- Weekly campaign cap (Sprint 8 · Phase 4) ---

const pipelineSchema = z.object({
  practiceId: z.uuid(),
  cap: z.coerce.number().int().min(0).max(100),
  paused: z.enum(["on", "off"]).optional().transform((v) => v === "on"),
});

export async function setPipeline(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await requireSuperAdmin();
  const p = pipelineSchema.safeParse(Object.fromEntries(formData));
  if (!p.success) return { ok: false, message: "Weekly limit must be a whole number from 0 to 100." };
  const { error } = await createAdminClient()
    .from("practice_pipeline_settings")
    .upsert({ practice_id: p.data.practiceId, weekly_case_cap: p.data.cap, paused: p.data.paused, updated_by: admin.id }, { onConflict: "practice_id" });
  if (error) return { ok: false, message: error.message };
  revalidatePath(`/admin/practices/${p.data.practiceId}`);
  revalidatePath("/admin");
  return { ok: true, message: p.data.paused ? `Paused. Limit set to ${p.data.cap} a week.` : `Limit set to ${p.data.cap} campaigns a week.` };
}
