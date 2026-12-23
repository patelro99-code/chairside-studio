import { CASE_TYPES, type CaseType } from "./classify";
import { screenSeconds, type ContentBody, type ContentFormat, type Frame, type PaperSize } from "./formats";

/**
 * Campaign kits: one cohesive set of assets per case (or per non-clinical topic batch).
 * Pure planning + the compliance-critical pieces every kit carries (cover slide, risks/alternatives
 * frame, Google Business Profile payload, Reel shot plan). Unit-tested.
 */

export type KitFormat = "carousel" | "reel" | "story" | "gbp_post" | "newsletter" | "follow_up_email" | "tv_video" | "leaflet";

export interface KitDeliverable {
  format: KitFormat;
  paperSize?: PaperSize;
  /** Before/after split is allowed on this asset (clinical cases with a locked pair only). */
  beforeAfter: boolean;
  /** Who this is for; follow-up emails go to patients who enquired about this treatment. */
  audience: "public" | "enquirers";
}

export const FULL_KIT: readonly KitFormat[] = ["carousel", "reel", "story", "gbp_post", "newsletter", "follow_up_email", "tv_video", "leaflet"];

export function planKit(p: { caseType: CaseType; paired: boolean; paperSize?: PaperSize }): KitDeliverable[] {
  const clinical = CASE_TYPES[p.caseType].clinical;
  const ba = clinical && p.paired;
  return FULL_KIT.map((format) => ({
    format,
    paperSize: format === "leaflet" ? (p.paperSize ?? "A5") : undefined,
    // Before/after only where the photo is the point and the disclosure footer fits.
    beforeAfter: ba && ["carousel", "reel", "story", "gbp_post", "tv_video"].includes(format),
    audience: format === "follow_up_email" ? "enquirers" : "public",
  }));
}

/** Topic used to draft each kit (evidence engine + library). */
export const KIT_TOPIC: Record<CaseType, string> = {
  bonding: "Composite bonding: what it involves",
  full_arch: "Full-arch implant bridges: what to expect",
  invisalign: "Clear aligner treatment: how it works",
  hygiene: "Hygiene visits and healthy gums",
  team_lifestyle: "Meet the team",
  unclassified: "Your dental care at our practice",
};

/** Risks, limits and alternatives per treatment: the balance UK advertising rules require. */
export const RISKS_AND_ALTERNATIVES: Record<CaseType, string> = {
  bonding: "Composite can chip or stain over time and may need polishing or repair. Alternatives include whitening, veneers or leaving teeth as they are. An assessment confirms whether it suits you.",
  full_arch: "Implant treatment involves surgery, healing time and ongoing maintenance, and isn't suitable for everyone. Alternatives include dentures or bridges. Your dentist will discuss risks and options at a consultation.",
  invisalign: "Aligners need wearing for most of the day, results depend on wear, and retainers are needed afterwards. Fixed braces are an alternative. An assessment confirms suitability.",
  hygiene: "Gum health depends on home care as well as hygiene visits, and some people need more frequent appointments. Your dental team will advise what suits you.",
  team_lifestyle: "",
  unclassified: "Every treatment has risks and alternatives. Your dentist will discuss what suits you at an assessment.",
};

export function riskFrame(caseType: CaseType): Frame | null {
  const body = RISKS_AND_ALTERNATIVES[caseType];
  return body ? { heading: "Is it right for you?", body, seconds: 6 } : null;
}

/** The compliant opening slide of a case carousel: factual, consent and variability stated up front. */
export function coverFrame(caseType: CaseType, beforeAfter: boolean): Frame {
  const label = CASE_TYPES[caseType].label;
  return beforeAfter
    ? { heading: `${label}: one patient's case`, body: "Shared with the patient's consent. Photos are unretouched. Individual results vary.", seconds: 5 }
    : { heading: label, body: "What it involves, who it suits, and what to ask at your assessment.", seconds: 5 };
}

/**
 * Shape a drafted body into its kit role: carousel opens with the cover, every clinical asset carries
 * the risks/alternatives frame, and clinical copy says results vary.
 */
export function shapeForKit(body: ContentBody, d: KitDeliverable, caseType: CaseType): ContentBody {
  const clinical = CASE_TYPES[caseType].clinical;
  const out: ContentBody = structuredClone(body);
  const risk = clinical ? riskFrame(caseType) : null;
  if (d.format === "carousel") {
    const middle = out.frames.slice(1, -1).slice(0, 4);
    const last = out.frames.at(-1);
    out.frames = [coverFrame(caseType, d.beforeAfter), ...middle, ...(risk ? [risk] : []), ...(last ? [last] : [])].slice(0, 8);
  } else if (risk && ["reel", "story", "tv_video"].includes(d.format) && out.frames.length) {
    // Insert before the call-to-action frame.
    // Make room by dropping a middle frame, never the risks or the next step.
    const max = d.format === "story" ? 5 : 8;
    out.frames = [...out.frames.slice(0, -1).slice(0, max - 2), d.format === "tv_video" ? { ...risk, seconds: screenSeconds(risk) } : risk, out.frames.at(-1)!];
  }
  if (risk && ["newsletter", "follow_up_email", "leaflet"].includes(d.format)) {
    out.sections = [...out.sections.filter((s) => s.heading !== "Next step"), { heading: risk.heading, body: risk.body }, ...out.sections.filter((s) => s.heading === "Next step")];
  }
  if (clinical && d.format === "gbp_post") {
    out.caption = `${out.caption.slice(0, 1500 - RISKS_AND_ALTERNATIVES[caseType].length - 2)}\n\n${RISKS_AND_ALTERNATIVES[caseType]}`.trim();
  }
  if (clinical && d.format === "follow_up_email") {
    out.title = `Following up on your ${CASE_TYPES[caseType].label.toLowerCase()} enquiry`;
  }
  if (clinical && !/results vary/i.test(out.caption) && out.caption) out.caption = `${out.caption}\n\nIndividual results vary.`;
  return out;
}

// ---------------------------------------------------------------------------
// Google Business Profile
// ---------------------------------------------------------------------------

export type GbpAction = "BOOK" | "LEARN_MORE" | "CALL";

/**
 * Body for the Business Profile API `accounts.locations.localPosts.create` (STANDARD post).
 * Kept with the kit; published by hand (copy/download) until API access is approved.
 */
export interface GbpPostPayload {
  languageCode: "en-GB";
  topicType: "STANDARD";
  summary: string;
  callToAction?: { actionType: GbpAction; url?: string };
  media: Array<{ mediaFormat: "PHOTO"; sourceUrl: string }>;
}

const GBP_SUMMARY_MAX = 1500;

export function gbpPostPayload(p: { summary: string; disclosure: string; ctaUrl?: string | null; action?: GbpAction; imageUrl?: string | null }): GbpPostPayload {
  const tail = p.disclosure ? `\n\n${p.disclosure}` : "";
  const room = GBP_SUMMARY_MAX - tail.length;
  const summary = (p.summary.length > room ? `${p.summary.slice(0, room - 1).trimEnd()}…` : p.summary) + tail;
  const action: GbpAction = p.action ?? (p.ctaUrl ? "LEARN_MORE" : "CALL");
  return {
    languageCode: "en-GB",
    topicType: "STANDARD",
    summary,
    // CALL uses the profile's phone number, so it carries no URL.
    callToAction: action === "CALL" ? { actionType: "CALL" } : p.ctaUrl && /^https:\/\//.test(p.ctaUrl) ? { actionType: action, url: p.ctaUrl } : undefined,
    media: p.imageUrl && /^https:\/\//.test(p.imageUrl) ? [{ mediaFormat: "PHOTO", sourceUrl: p.imageUrl }] : [],
  };
}

// ---------------------------------------------------------------------------
// Reel
// ---------------------------------------------------------------------------

export interface ReelShot {
  seconds: number;
  caption: string;
  /** Photo for this shot, or the processed clip. */
  source: { kind: "photo"; assetId: string; motion: "slow_zoom_in" | "slow_pan" | "split_reveal" } | { kind: "clip"; videoId: string } | { kind: "card" };
}

export interface ReelPlan {
  totalSeconds: number;
  shots: ReelShot[];
  /** "ready": a 9:16 clip exists; "photos": motion cut from photos; "script": copy only (no media yet). */
  mode: "ready" | "photos" | "script";
  disclosure: string;
}

/**
 * Shot list for the Reel. Before/after photos only ever move (pan/zoom), never change; the reveal is a
 * side-by-side split. A processed clip (when ffmpeg is configured) leads if available.
 */
export function reelPlan(p: { frames: Frame[]; before: string[]; after: string[]; others: string[]; videoId?: string | null; disclosure: string }): ReelPlan {
  const shots: ReelShot[] = [];
  const caption = (i: number) => p.frames[i]?.heading ?? "";
  if (p.videoId) shots.push({ seconds: 6, caption: caption(0), source: { kind: "clip", videoId: p.videoId } });
  if (p.before[0]) shots.push({ seconds: 3, caption: shots.length ? caption(1) : caption(0), source: { kind: "photo", assetId: p.before[0], motion: "slow_zoom_in" } });
  if (p.before[0] && p.after[0]) shots.push({ seconds: 4, caption: "Before · After", source: { kind: "photo", assetId: p.after[0], motion: "split_reveal" } });
  for (const id of p.others.slice(0, 2)) shots.push({ seconds: 3, caption: caption(shots.length) || caption(1), source: { kind: "photo", assetId: id, motion: "slow_pan" } });
  for (const f of p.frames.slice(-2)) shots.push({ seconds: Math.min(6, Math.max(3, f.seconds ?? 4)), caption: f.heading, source: { kind: "card" } });
  const mode = p.videoId ? "ready" : shots.some((s) => s.source.kind === "photo") ? "photos" : "script";
  return { totalSeconds: shots.reduce((n, s) => n + s.seconds, 0), shots, mode, disclosure: p.disclosure };
}

export const KIT_FORMAT_LABEL: Record<KitFormat, string> = {
  carousel: "Carousel",
  reel: "Reel",
  story: "Story",
  gbp_post: "Google Business Profile",
  newsletter: "Newsletter spotlight",
  follow_up_email: "Follow-up email",
  tv_video: "Waiting-room TV",
  leaflet: "Flyer",
};

export const isKitFormat = (f: ContentFormat): f is KitFormat => (FULL_KIT as readonly string[]).includes(f);
