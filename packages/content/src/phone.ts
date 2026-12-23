/** Finds phone numbers in public text, so each one can be tapped. */

export interface TextPart {
  text: string;
  /** tel: address, when this part is a phone number. */
  tel?: string;
}

export const telHref = (phone: string) => `tel:${phone.trim().startsWith("+") ? "+" : ""}${phone.replace(/\(0\)/, "").replace(/\D/g, "")}`;

// Full numbers (01234 567890, +44 (0)20 7946 0000, 0800 123 456) and the emergency lines when we say "call" or name them.
const PHONE = /(?<![\w£€$.])(?:\+\d[\d ()-]{8,18}\d|\(?0\d[\d ()-]{7,14}\d)(?![\w%])|(?<=\bNHS )111\b|(?<=\bcall )(?:999|112|911|000)\b/g;

export function phoneParts(text: string): TextPart[] {
  const out: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(PHONE)) {
    const digits = m[0].replace(/\D/g, "").length;
    if (digits > 3 && (digits < 10 || digits > 15)) continue;
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: m[0], tel: telHref(m[0]) });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** Words to wrap on, with each phone number kept in one piece so it never splits over two lines. */
export function wrapWords(text: string): string[] {
  const glued = phoneParts(text.replace(/\s+/g, " ").trim()).map((p) => (p.tel ? p.text.replace(/ /g, "\u00a0") : p.text)).join("");
  return glued.split(" ").filter(Boolean).map((w) => w.replace(/\u00a0/g, " "));
}
