import type { ContentFormat } from "./formats";

/**
 * Consent scope (UK pilot): where a patient agreed their photos can be used. Mirrors the database's
 * private.channel_for_format / consent_channels exactly (a test pins them together).
 */
export const CONSENT_CHANNELS = ["social", "web", "email", "print", "in_practice"] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];

export const CONSENT_CHANNEL_LABEL: Record<ConsentChannel, string> = {
  social: "Social media",
  web: "Website & Google Business Profile",
  email: "Email & newsletters",
  print: "Printed flyers",
  in_practice: "In-practice screens",
};

export function channelForFormat(format: ContentFormat | string): ConsentChannel {
  switch (format) {
    case "gbp_post":
      return "web";
    case "newsletter":
    case "follow_up_email":
      return "email";
    case "leaflet":
      return "print";
    case "tv_video":
      return "in_practice";
    default:
      return "social";
  }
}

export interface ConsentFormInput {
  channels: string[];
  fullFace: boolean;
  photosCheckedNoFullFace: boolean;
  signedOn: string;
  expiresOn: string | null;
  documentSha256: string | null;
}

/** Client/server validation before the RPC (the database re-checks everything). `today` is a UK date. */
export function validateConsentForm(f: ConsentFormInput, today: string): { ok: true; channels: ConsentChannel[] } | { ok: false; message: string } {
  const channels = [...new Set(f.channels)].filter((c): c is ConsentChannel => (CONSENT_CHANNELS as readonly string[]).includes(c)).sort();
  if (!channels.length) return { ok: false, message: "Tick where the patient agreed their photos can be used." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.signedOn) || f.signedOn > today) return { ok: false, message: "Enter the date the patient signed (not in the future)." };
  if (f.expiresOn && (!/^\d{4}-\d{2}-\d{2}$/.test(f.expiresOn) || f.expiresOn < today)) return { ok: false, message: "That consent has already expired." };
  if (f.expiresOn && f.expiresOn < f.signedOn) return { ok: false, message: "Expiry can't be before the signing date." };
  if (f.documentSha256 && !/^[0-9a-f]{64}$/.test(f.documentSha256)) return { ok: false, message: "Couldn't fingerprint that document; try again." };
  if (!f.fullFace && !f.photosCheckedNoFullFace) return { ok: false, message: "Confirm the photos show no full face, or tick that the consent covers identifiable photos." };
  return { ok: true, channels };
}
