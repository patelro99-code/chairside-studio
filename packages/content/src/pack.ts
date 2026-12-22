import { KIT_FORMAT_LABEL, type KitFormat } from "./kit";
import { badgeFor, BADGE_LABEL, type ReviewItem } from "./review";
import type { ContentFormat } from "./formats";
import { channelForFormat, CONSENT_CHANNEL_LABEL, type ConsentChannel } from "./consent";

/**
 * What goes into a kit's download pack (pure; unit-tested). Rules:
 *  - only approved designs leave, in every kit, so a campaign with one design still needing revision
 *    can ship the approved rest;
 *  - the database's export check has the last word on each design (`exportBlock`);
 *  - designs that need revision are never included;
 *  - every pack carries a README with the disclosures and what was left out and why.
 */

export interface PackItem extends Pick<ReviewItem, "id" | "format" | "status" | "compliancePassed" | "complianceStatus"> {
  frames: number;
  paperSize?: string | null;
  disclosures: string[];
  title: string;
  /** Why the database refuses to let this design out right now. Null = allowed. */
  exportBlock?: string | null;
}

export interface PackFile {
  path: string;
  itemId: string;
  kind: "frame_png" | "leaflet_pdf" | "email_html" | "caption_txt" | "gbp_json" | "reel_json";
  frame?: number;
}

export interface PackPlan {
  allowed: boolean;
  reason?: string;
  files: PackFile[];
  excluded: Array<{ itemId: string; title: string; reason: string }>;
  readme: string;
}

const SLUG: Partial<Record<ContentFormat, string>> = {
  carousel: "carousel",
  reel: "reel",
  story: "story",
  gbp_post: "google-business-profile",
  newsletter: "newsletter",
  follow_up_email: "follow-up-email",
  tv_video: "waiting-room-tv",
  leaflet: "flyer",
  social_post: "post",
};

export function safeName(s: string): string {
  return s.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase().slice(0, 60) || "campaign";
}

export function planPack(
  kit: { title: string; status: string; isClinical: boolean; payloads: { gbp_post?: unknown; reel_plan?: unknown }; consentBlocked?: boolean },
  items: PackItem[],
  /** Channels the patient's consent covers (clinical kits). Undefined = no channel limit. */
  consentChannels?: readonly ConsentChannel[],
): PackPlan {
  if (kit.consentBlocked) {
    return { allowed: false, reason: "This campaign is blocked because the patient's consent was withdrawn or has expired.", files: [], excluded: [], readme: "" };
  }
  if (!items.some((i) => i.status === "approved")) {
    return { allowed: false, reason: kit.isClinical ? "Clinical campaigns can be downloaded once a clinician has approved them." : "Approve at least one design first.", files: [], excluded: [], readme: "" };
  }
  const files: PackFile[] = [];
  const excluded: PackPlan["excluded"] = [];
  let n = 0;
  for (const it of items) {
    if (it.status === "dismissed" || it.status === "archived") continue;
    if (badgeFor({ ...it, rating: null }, kit.isClinical) === "needs_revision") {
      excluded.push({ itemId: it.id, title: it.title, reason: BADGE_LABEL.needs_revision });
      continue;
    }
    if (it.status !== "approved") {
      excluded.push({ itemId: it.id, title: it.title, reason: "Not approved" });
      continue;
    }
    if (it.exportBlock) {
      excluded.push({ itemId: it.id, title: it.title, reason: it.exportBlock.replace(/^\w+:\s*/, "") });
      continue;
    }
    if (consentChannels && !consentChannels.includes(channelForFormat(it.format))) {
      excluded.push({ itemId: it.id, title: it.title, reason: `Not covered by the patient's consent (${CONSENT_CHANNEL_LABEL[channelForFormat(it.format)].toLowerCase()})` });
      continue;
    }
    n++;
    const dir = `${String(n).padStart(2, "0")}-${SLUG[it.format] ?? it.format}`;
    if (it.format === "leaflet") files.push({ path: `${dir}/flyer-${(it.paperSize ?? "A5").toLowerCase()}.pdf`, itemId: it.id, kind: "leaflet_pdf" });
    else if (it.format === "newsletter" || it.format === "follow_up_email") files.push({ path: `${dir}/${SLUG[it.format]}.html`, itemId: it.id, kind: "email_html" });
    else {
      for (let f = 0; f < Math.max(1, Math.min(10, it.frames)); f++) files.push({ path: `${dir}/${it.format === "carousel" ? "slide" : "frame"}-${f + 1}.png`, itemId: it.id, kind: "frame_png", frame: f });
      files.push({ path: `${dir}/caption.txt`, itemId: it.id, kind: "caption_txt" });
    }
    if (it.format === "gbp_post" && kit.payloads.gbp_post) files.push({ path: `${dir}/business-profile-post.json`, itemId: it.id, kind: "gbp_json" });
    if (it.format === "reel" && kit.payloads.reel_plan) files.push({ path: `${dir}/reel-shot-plan.json`, itemId: it.id, kind: "reel_json" });
  }
  const disclosures = [...new Set(items.flatMap((i) => i.disclosures))];
  const readme = [
    `${kit.title}`,
    "",
    kit.isClinical ? "Clinical campaign · approved by a clinician at the practice." : "Campaign pack.",
    "",
    "Disclosures that must stay visible wherever these are used:",
    ...disclosures.map((d) => `  - ${d}`),
    "",
    kit.isClinical ? "Before/after photos are pseudonymised clinical images: unretouched (crop/framing only), metadata removed. They can still identify a patient to people who know them; do not edit or filter them, and only use them where the patient's consent covers." : "",
    ...(excluded.length ? ["", "incomplete: true (this pack does not contain every design in the campaign)", "Not included:", ...excluded.map((e) => `  - ${e.title}: ${e.reason}`)] : []),
    "",
    "Formats: " + [...new Set(items.map((i) => (KIT_FORMAT_LABEL as Record<string, string>)[i.format as KitFormat] ?? i.format))].join(", "),
  ]
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n");
  return { allowed: files.length > 0, reason: files.length ? undefined : "Nothing in this campaign is ready to download yet.", files, excluded, readme };
}
