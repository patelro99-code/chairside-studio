export type ContentFormat = "social_post" | "carousel" | "story" | "reel" | "tv_video" | "leaflet" | "newsletter" | "gbp_post" | "follow_up_email";
export type PaperSize = "A4" | "A5" | "LETTER";

export interface FormatSpec {
  label: string;
  width: number;
  height: number;
  /** Max caption / body characters (platform limits with margin). */
  captionLimit: number;
  frames?: { min: number; max: number };
}

export const FORMATS: Record<ContentFormat, FormatSpec> = {
  social_post: { label: "Social post (4:5)", width: 1080, height: 1350, captionLimit: 2000 },
  carousel: { label: "Carousel (4:5)", width: 1080, height: 1350, captionLimit: 2000, frames: { min: 3, max: 8 } },
  story: { label: "Story (9:16)", width: 1080, height: 1920, captionLimit: 300, frames: { min: 1, max: 5 } },
  reel: { label: "Reel (9:16 video)", width: 1080, height: 1920, captionLimit: 2000, frames: { min: 3, max: 8 } },
  tv_video: { label: "Waiting-room TV (16:9 video)", width: 1920, height: 1080, captionLimit: 0, frames: { min: 3, max: 10 } },
  leaflet: { label: "Print leaflet", width: 0, height: 0, captionLimit: 0 },
  newsletter: { label: "Email newsletter", width: 600, height: 0, captionLimit: 0 },
  // Google Business Profile "What's new" post: 4:3 image, summary up to 1,500 characters.
  gbp_post: { label: "Google Business Profile post (4:3)", width: 1200, height: 900, captionLimit: 1500, frames: { min: 1, max: 1 } },
  follow_up_email: { label: "Follow-up email", width: 600, height: 0, captionLimit: 0 },
};

/** Formats delivered as email HTML rather than images. */
export const EMAIL_FORMATS: readonly ContentFormat[] = ["newsletter", "follow_up_email"];
export const isEmailFormat = (f: string): boolean => (EMAIL_FORMATS as readonly string[]).includes(f);
/** Formats with no rendered image (print PDF or email HTML). */
export const isDocumentFormat = (f: string): boolean => f === "leaflet" || isEmailFormat(f);

/** PDF points (1/72 in). */
export const PAPER: Record<PaperSize, { width: number; height: number; label: string }> = {
  A4: { width: 595.28, height: 841.89, label: "A4" },
  A5: { width: 419.53, height: 595.28, label: "A5" },
  LETTER: { width: 612, height: 792, label: "US Letter" },
};

/** One frame/slide/scene of visual content. */
export interface Frame {
  heading: string;
  body: string;
  /** Seconds on screen for video formats. */
  seconds?: number;
  imageAssetId?: string | null;
}

export interface ContentBody {
  title: string;
  hook: string;
  caption: string;
  hashtags: string[];
  altText: string;
  frames: Frame[];
  /** Leaflet / newsletter sections. */
  sections: Array<{ heading: string; body: string }>;
  callToAction: string;
}

export interface Citation {
  documentTitle: string;
  heading: string | null;
  location: Record<string, unknown>;
  evidenceLevel: string | null;
}

/** Seconds a waiting-room frame stays up: long enough to read from across the room, never under 7. */
export function screenSeconds(f: { heading: string; body: string }): number {
  const words = `${f.heading} ${f.body}`.split(/\s+/).filter(Boolean).length;
  return Math.min(15, Math.max(7, Math.ceil(words / 2.5) + 2));
}
