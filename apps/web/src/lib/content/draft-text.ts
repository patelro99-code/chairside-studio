import { framesFor, isDocumentFormat, type ContentBody, type ContentFormat, type Frame } from "@chairside/content";

/** Plain comparisons and labels for a draft's words. Safe to use in the browser. */

/** A person changed the words. Kept inside the saved draft, so it travels with exactly those words. */
export interface EditMark {
  by: string;
  at: string;
}
export type EditableBody = ContentBody & { edited?: EditMark | null };

const words = (b: ContentBody) => [
  b.title,
  b.hook,
  b.caption,
  b.callToAction,
  b.altText,
  (b.hashtags ?? []).join(" "),
  (b.frames ?? []).map((f) => [f.heading, f.body]),
  (b.sections ?? []).map((s) => [s.heading, s.body]),
];

/** Same words, whatever order the database keeps them in. */
export const sameWords = (a: ContentBody, b: ContentBody): boolean => JSON.stringify(words(a)) === JSON.stringify(words(b));

/** Same words and same timings: nothing is waiting to be saved. */
export const sameDraft = (a: ContentBody, b: ContentBody): boolean => sameWords(a, b) && JSON.stringify((a.frames ?? []).map((f) => f.seconds ?? 5)) === JSON.stringify((b.frames ?? []).map((f) => f.seconds ?? 5));

/** Records who changed the words, only if they really changed. Otherwise keeps whatever record was there. */
export function markEdited(before: ContentBody, after: ContentBody, by: string | null, at = new Date().toISOString()): EditableBody {
  const kept = (before as EditableBody).edited ?? null;
  const { edited: _old, ...rest } = after as EditableBody;
  if (by && !sameWords(before, after)) return { ...rest, edited: { by, at } };
  return kept ? { ...rest, edited: kept } : rest;
}

export function editMark(b: ContentBody): EditMark | null {
  const m = (b as EditableBody).edited;
  return m && typeof m.by === "string" && typeof m.at === "string" && !Number.isNaN(Date.parse(m.at)) ? { by: m.by, at: m.at } : null;
}

/** Which saved field a single-picture post draws under its headline (the same choice framesFor makes). Null = the slides are edited directly. */
export function pictureTextField(format: ContentFormat, b: ContentBody): { list: "frames" | "sections"; index: number } | null {
  if (isDocumentFormat(format)) return null;
  if (format === "social_post") return b.frames[1] ? { list: "frames", index: 1 } : b.sections[0] ? { list: "sections", index: 0 } : null;
  return !b.frames.length && b.sections[0] ? { list: "sections", index: 0 } : null;
}

/** The words drawn on one picture, as one piece of text. */
export const frameWords = (f: Pick<Frame, "heading" | "body">) => [f.heading, f.body].map((s) => (s ?? "").trim()).filter(Boolean).join(". ").replace(/([.!?])\. /g, "$1 ");

/** A picture description that says what the picture says, cut at a word end to fit the 300-character field. */
export function pictureAlt(format: ContentFormat, b: ContentBody): string {
  const s = frameWords(framesFor(format, b)[0]);
  return s.length <= 300 ? s : `${s.slice(0, 299).replace(/\s+\S*$/, "")}…`;
}

/** If the picture description was the automatic one, it follows the picture when the words change. A description someone wrote is left alone. */
export function followPicture(format: ContentFormat, before: ContentBody, after: ContentBody): ContentBody {
  if (isDocumentFormat(format) || !before.altText || before.altText !== pictureAlt(format, before) || after.altText !== before.altText) return after;
  return { ...after, altText: pictureAlt(format, after) };
}
