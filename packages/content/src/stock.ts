import type { Category } from "./library";

/**
 * Arc's built-in photography for generic adverts. Illustrative lifestyle and clinic scenes only: never
 * before/after, never close-up "perfect teeth", never presented as a patient's result.
 */

export type ImagePlan = "studio" | "studio_pro";

export interface ImageEntitlements {
  /** Curated free-licence photo library. */
  library: boolean;
  /** On-brand AI-generated illustrations. */
  ai: boolean;
  aiPerMonth: number;
}

/** What each subscription includes. Pilot practices get Studio Pro's allowance so they can judge it. */
export function imageEntitlements(plan: ImagePlan, pilot: boolean): ImageEntitlements {
  if (plan === "studio_pro" || pilot) return { library: true, ai: true, aiPerMonth: 60 };
  return { library: true, ai: false, aiPerMonth: 0 };
}

/** Search terms for the free-licence library: people and places, not mouths. */
export const LIBRARY_QUERIES: Record<Category, string[]> = {
  implants: ["senior couple laughing dinner", "older man smiling restaurant", "dentist consultation older patient"],
  bonding: ["woman laughing friends cafe", "confident young professional smiling", "dentist showing patient tablet"],
  whitening: ["bride smiling wedding day", "friends laughing summer party", "woman smiling portrait natural light"],
  hygiene: ["dental hygienist modern clinic", "family brushing teeth bathroom", "modern dental clinic interior"],
  orthodontics: ["clear aligner in hand", "young professional smiling office", "teenager smiling outdoors"],
  preventive: ["family smiling park", "modern dental reception", "dentist talking with patient"],
};

const ALT_BLOCK = /\b(before|after|braces? off|surgery|surgical|blood|injur|extract|x-?ray|syringe|needle|crying|pain|toothache|close-?up of teeth|mouth open|veneers? result)\b/i;

/** Reject library results whose description suggests a result, a procedure or distress. */
export function acceptableLibraryImage(alt: string | null | undefined): boolean {
  return Boolean(alt && alt.trim().length > 3) && !ALT_BLOCK.test(alt!);
}

const AI_SCENES: Record<Category, string[]> = {
  implants: ["a relaxed couple in their sixties sharing a meal in a bright restaurant, laughing", "a dentist and an older patient talking calmly in a modern consultation room"],
  bonding: ["a young professional laughing with friends at a cafe table", "a dentist showing a patient a smile design on a tablet in a modern clinic"],
  whitening: ["friends laughing together at a summer garden party", "a woman smiling naturally in soft window light at home"],
  hygiene: ["a calm, modern dental surgery with soft daylight and plants", "a hygienist chatting with a relaxed patient in a bright clinic"],
  orthodontics: ["a hand holding a clear aligner case on a desk beside a laptop", "a young professional smiling on a video call at work"],
  preventive: ["a family walking in a park on a sunny afternoon, smiling", "a welcoming dental reception with warm wood and natural light"],
};

/** Prompt for an on-brand illustrative image. The safety tail is always appended. */
export function aiImagePrompt(category: Category, variant: number, brand: { primary: string; accent: string }): string {
  const scenes = AI_SCENES[category];
  const scene = scenes[Math.abs(variant) % scenes.length];
  return [
    `Editorial lifestyle photograph: ${scene}.`,
    `Natural, candid, warm and premium; soft natural light; subtle colour accents in ${brand.primary} and ${brand.accent}; shallow depth of field; no text, no logos, no watermarks.`,
    "Mouths closed or gently smiling at normal distance. No close-ups of teeth, no dental procedures, no before and after, no medical instruments near faces, no children.",
  ].join(" ");
}

export function monthKey(d: Date): string {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit" }).formatToParts(d);
  return `${p.find((x) => x.type === "year")!.value}-${p.find((x) => x.type === "month")!.value}`;
}
