/**
 * Turns a post's own caption into short scene prompts for AI video (Runway text-to-video).
 * The scenes illustrate the message (atmosphere, the practice, the feeling) rather than show treatment
 * results: an AI clip of someone's teeth would read as a real before/after, which Arc never makes up.
 */

const MAX_PROMPT = 1000;

/** Strips the parts of a social caption that mean nothing to a video model. */
export function cleanCaption(caption: string): string {
  return caption
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[#@][\p{L}\p{N}_]+/gu, " ")
    .replace(/\p{Extended_Pictographic}/gu, " ")
    .replace(/[‍️]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Splits text into at most `n` roughly even runs of whole sentences. */
export function splitBeats(text: string, n: number): string[] {
  const count = Math.max(1, Math.min(6, Math.floor(n)));
  const sentences = text.match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  if (!sentences.length) return [];
  if (sentences.length <= count) return sentences;
  const out: string[] = [];
  const per = sentences.length / count;
  for (let i = 0; i < count; i++) out.push(sentences.slice(Math.round(i * per), Math.round((i + 1) * per)).join(" "));
  return out.filter(Boolean);
}

const LOOK =
  "Cinematic, calm footage for a dental practice's social video. Bright, modern, welcoming clinic or everyday-life setting, soft natural light, shallow depth of field, one smooth slow camera move. No on-screen text, captions, logos or watermarks.";
const GUARD = "Do not show close-ups of teeth, mouths or dental work, and no before-and-after comparisons.";

/** One scene prompt per beat of the caption. Empty when the caption has no words to work from. */
export function brollPrompts(caption: string, scenes: number, practiceName?: string): string[] {
  const text = cleanCaption(caption);
  const beats = splitBeats(text, scenes);
  return beats.map((beat, i) => {
    const where = practiceName ? ` Setting inspired by ${practiceName.slice(0, 80)}.` : "";
    const lead = i === 0 ? "Opening shot." : i === beats.length - 1 ? "Closing shot, warm and reassuring." : "Middle shot.";
    const head = `${lead} ${LOOK}${where} The scene should feel like this message: "`;
    const tail = `" ${GUARD}`;
    const room = MAX_PROMPT - head.length - tail.length;
    return `${head}${beat.slice(0, Math.max(40, room)).trim()}${tail}`.slice(0, MAX_PROMPT);
  });
}

/** Spreads a script's words over `seconds` of video as short burned-in captions (start offset `from`). */
export function timedCaptions(script: string, from: number, seconds: number, maxWords = 6): Array<{ start: number; end: number; text: string }> {
  const words = cleanCaption(script).split(" ").filter(Boolean);
  if (!words.length || seconds <= 0) return [];
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += maxWords) chunks.push(words.slice(i, i + maxWords).join(" "));
  const total = chunks.reduce((s, c) => s + c.length, 0);
  let t = from;
  return chunks.map((text) => {
    const len = (text.length / total) * seconds;
    const c = { start: t, end: t + len, text };
    t += len;
    return c;
  });
}
