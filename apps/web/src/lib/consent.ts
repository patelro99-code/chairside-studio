import "server-only";
import { CONSENT_CHANNELS, channelForFormat, type ConsentChannel, type ConsentFormInput, validateConsentForm } from "@chairside/content";
import { ayrshareConfigured, cancelAtProvider, providerPublishedUrls } from "@/lib/social";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Consent ledger v1 (app side). The database owns the rules (private.consent_allows); this module asks
 * it, and handles the one thing it can't: cancelling posts already handed to a social provider.
 */

export interface ConsentState {
  active: boolean;
  state: "granted" | "revoked" | "expired" | "none" | "not_required";
  channels: ConsentChannel[];
  fullFace: boolean;
  expiresOn: string | null;
}

export const londonToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now);

/** null = allowed; otherwise the plain-English reason (prefix "consent: " stripped). */
export async function consentCheck(caseId: string | null, format?: string | null): Promise<string | null> {
  if (!caseId) return null;
  const { data, error } = await createAdminClient().rpc("consent_check", { p_case_id: caseId, p_channel: format ? channelForFormat(format) : null });
  if (error) return "Couldn't confirm the patient's consent; try again.";
  return typeof data === "string" && data ? data.replace(/^consent:\s*/, "") : null;
}

/** Channels the case's consent covers right now (all for non-clinical; [] when inactive). */
export async function consentChannels(caseId: string): Promise<ConsentChannel[]> {
  const checks = await Promise.all(CONSENT_CHANNELS.map(async (ch) => [ch, await consentCheckChannel(caseId, ch)] as const));
  return checks.filter(([, reason]) => reason === null).map(([ch]) => ch);
}

async function consentCheckChannel(caseId: string, channel: ConsentChannel): Promise<string | null> {
  const { data, error } = await createAdminClient().rpc("consent_check", { p_case_id: caseId, p_channel: channel });
  if (error) return "error";
  return typeof data === "string" && data ? data : null;
}

/** Clinician records consent with its scope. Runs as the user: the database records who and checks role. */
export async function recordConsent(caseId: string, input: ConsentFormInput): Promise<{ ok: boolean; message: string }> {
  const v = validateConsentForm(input, londonToday());
  if (!v.ok) return v;
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_case_consent", {
    p_case_id: caseId,
    p_channels: v.channels,
    p_full_face: input.fullFace,
    p_signed_on: input.signedOn,
    p_expires_on: input.expiresOn,
    p_document_sha256: input.documentSha256,
    p_form_version: "chairside-v1",
    p_photos_checked_no_full_face: input.photosCheckedNoFullFace,
  });
  if (error) return { ok: false, message: /clinician or owner/i.test(error.message) ? "Only a clinician at this practice can record consent." : error.message.replace(/^consent:\s*/, "") };
  return { ok: true, message: "Consent recorded." };
}

export interface WithdrawResult {
  ok: boolean;
  message: string;
  cancelled: number;
  providerFailures: number;
  published: Array<{ id: string; platforms: string[] | null; post_urls: Record<string, string> | null }>;
}

interface CancelledPost {
  id: string;
  practice_id: string;
  provider: string;
  provider_post_id: string | null;
  status?: string;
}

export { CANCEL_STALL_MINUTES } from "@/lib/consent-constants";

/**
 * Cancel at the provider the posts the database put in cancel_pending. Only the provider's confirmation
 * moves a post to "cancelled". If the provider already published it, the post is recorded as published
 * (the database flags it for takedown). Anything else stays cancel_pending for the next poll to retry.
 */
export async function cancelProviderPosts(posts: CancelledPost[]): Promise<number> {
  const db = createAdminClient();
  let failures = 0;
  for (const p of posts) {
    if (p.status && p.status !== "cancel_pending") continue;
    if (p.provider === "sandbox" || !p.provider_post_id) {
      await db.from("scheduled_posts").update({ status: "cancelled" }).eq("id", p.id).eq("status", "cancel_pending");
      continue;
    }
    try {
      if (!ayrshareConfigured()) throw new Error("Social provider not configured");
      await cancelAtProvider(p.practice_id, p.provider_post_id);
      await db.from("scheduled_posts").update({ status: "cancelled", error: "Consent withdrawn: cancelled at the provider" }).eq("id", p.id).eq("status", "cancel_pending");
    } catch (err) {
      let live: Record<string, string> | null = null;
      let gone = isNotFound(err);
      if (!gone) {
        try {
          if (ayrshareConfigured()) live = await providerPublishedUrls(p.practice_id, p.provider_post_id);
        } catch (e) {
          gone = isNotFound(e); // otherwise status unknown: keep pending
        }
      }
      if (gone) {
        // The provider no longer has it (deleted there, or expired): nothing can go out. Reconciled.
        await db.from("scheduled_posts").update({ status: "cancelled", error: "Consent withdrawn: not found at the provider (already removed)" }).eq("id", p.id).eq("status", "cancel_pending");
        continue;
      }
      failures++;
      const { data: row } = await db.from("scheduled_posts").select("cancel_attempts").eq("id", p.id).maybeSingle();
      const attempts = ((row?.cancel_attempts as number | undefined) ?? 0) + 1;
      if (live) {
        // Too late: it's live. Record it (flagged for takedown) instead of pretending it was cancelled.
        await db.from("scheduled_posts").update({ status: "published", published_at: new Date().toISOString(), post_urls: live, cancel_attempts: attempts }).eq("id", p.id).eq("status", "cancel_pending");
      } else {
        await db
          .from("scheduled_posts")
          .update({ cancel_attempts: attempts, error: `Cancel not confirmed by the provider (attempt ${attempts}): ${(err as Error).message}`.slice(0, 300) })
          .eq("id", p.id)
          .eq("status", "cancel_pending");
      }
    }
  }
  return failures;
}

const isNotFound = (e: unknown) => /\b404\b|not found/i.test((e as Error)?.message ?? "");

/** Retry unconfirmed provider cancels (every poll). */
export async function retryPendingCancels(): Promise<{ pending: number; failures: number }> {
  const { data } = await createAdminClient().from("scheduled_posts").select("id, practice_id, provider, provider_post_id, status").eq("status", "cancel_pending").limit(50);
  const posts = (data ?? []) as CancelledPost[];
  return { pending: posts.length, failures: posts.length ? await cancelProviderPosts(posts) : 0 };
}

/** Withdraw consent (owner, clinician or marketing; reason optional). Runs as the user. */
export async function withdrawConsent(caseId: string, reason: string | null): Promise<WithdrawResult> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("revoke_case_consent", { p_case_id: caseId, p_reason: reason?.trim() || null });
  if (error || !data) return { ok: false, message: "Couldn't withdraw consent for this case.", cancelled: 0, providerFailures: 0, published: [] };
  const r = data as { cancelled: number; cancelled_posts: CancelledPost[]; published: WithdrawResult["published"] };
  const providerFailures = await cancelProviderPosts(r.cancelled_posts ?? []);
  const pub = r.published?.length ?? 0;
  const message = [
    "Consent withdrawn. Nothing more will be made, scheduled or downloaded from this case.",
    r.cancelled ? `${r.cancelled} scheduled post${r.cancelled === 1 ? "" : "s"} cancelled.` : "",
    providerFailures ? `${providerFailures} couldn't be confirmed as cancelled at the social network yet; we'll keep retrying and the Chairside team is alerted if it stalls.` : "",
    pub ? `${pub} post${pub === 1 ? " is" : "s are"} already live: please take ${pub === 1 ? "it" : "them"} down (listed below).` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return { ok: true, message, cancelled: r.cancelled, providerFailures, published: r.published ?? [] };
}

/** Daily: expired consent gets the same effects as a withdrawal. */
export async function sweepExpiredConsent(): Promise<{ cases: number; providerFailures: number }> {
  const { data, error } = await createAdminClient().rpc("sweep_expired_consent");
  if (error) throw new Error(`Consent sweep failed: ${error.message}`);
  const r = (data ?? { cases: 0, cancelled_posts: [] }) as { cases: number; cancelled_posts: CancelledPost[] };
  return { cases: r.cases, providerFailures: await cancelProviderPosts(r.cancelled_posts ?? []) };
}
