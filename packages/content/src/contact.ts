import type { ContentFormat } from "./formats";

/**
 * The "how to get in touch" line. It goes into the draft before approval, so the number is read and approved with
 * everything else and is never added afterwards.
 */

/** Stands where the number should be when the practice hasn't saved one. The checker points it out; it doesn't block. */
export const PHONE_MISSING = "[add your phone number]";

export interface ContactRequest {
  format: ContentFormat;
  /** The practice's saved public number. */
  phone?: string | null;
  /** Finishes "Call us on … ", for example "to ask about teeth whitening". */
  reason?: string;
}

export function contactLine({ format, phone, reason = "to find out more" }: ContactRequest): string {
  const number = phone?.trim() || PHONE_MISSING;
  // People watching the waiting-room screen are already in the building.
  if (format === "tv_video") return `Ask at reception ${reason.replace(/^to ask about /, "about ")}.`;
  if (format === "leaflet") return `Speak to reception, or call us on ${number}, ${reason}.`;
  return `Call us on ${number} ${reason}.`;
}

/** Adds the contact line to a draft that leaves it out (an AI-written draft can). */
export function withContact<T extends { caption: string; callToAction: string; frames: Array<{ heading: string; body: string }>; sections: Array<{ heading: string; body: string }> }>(b: T, line: string, captionLimit: number): T {
  if ([b.caption, b.callToAction, ...b.frames.map((f) => f.body), ...b.sections.map((s) => s.body)].some((s) => s.includes(line))) return b;
  const out: T = { ...b, callToAction: line };
  if (b.caption && b.caption.length + line.length + 2 <= captionLimit) out.caption = `${b.caption}\n\n${line}`;
  const last = b.frames.at(-1);
  if (last && b.frames.length > 1 && /next step|get in touch|contact|call us|book/i.test(last.heading)) out.frames = [...b.frames.slice(0, -1), { ...last, body: line }];
  if (!b.frames.length) out.sections = [...b.sections, { heading: "Next step", body: line }].slice(-8);
  return out;
}

/** Paragraphs, then as many of `extra` (whole sentences) as fit. Nothing is ever cut part-way through. */
export function captionWithin(limit: number, p: { opening: string; must: string[]; extra: string[]; closing: string }): string {
  if (!limit) return "";
  const build = (middle: string[]) => [p.opening, middle.join(" "), p.closing].filter(Boolean).join("\n\n");
  let middle = [...p.must];
  for (const s of p.extra) if (build([...middle, s]).length <= limit) middle = [...middle, s];
  while (middle.length && build(middle).length > limit) middle.pop();
  const full = build(middle);
  return full.length <= limit ? full : p.closing.length <= limit ? p.closing : "";
}
