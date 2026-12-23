import { BALANCE_LINE, compliantText, type Region } from "./compliance";
import { captionWithin, contactLine } from "./contact";
import { FORMATS, isDocumentFormat, screenSeconds, type Citation, type ContentBody, type ContentFormat } from "./formats";

/**
 * Turns retrieved seminar passages into a structured draft. Two engines share
 * one contract (`ContentBody`):
 *   - LLM (live): `buildPrompt()` → Claude on Bedrock, JSON out, validated by `parseDraft()`.
 *   - Extractive (sandbox): `extractiveDraft()` composes the draft only from
 *     sentences in the sources, so it never invents clinical claims.
 */

export interface SourcePassage {
  documentTitle: string;
  heading: string | null;
  content: string;
  location: Record<string, unknown>;
  evidenceLevel: string | null;
}

export interface Voice {
  formality?: string;
  person?: string;
  spelling?: string;
  readingAge?: number;
  do?: string[];
  avoid?: string[];
}

export interface DraftRequest {
  format: ContentFormat;
  topic: string;
  audience: "patients" | "referring_dentists";
  sources: SourcePassage[];
  voice: Voice;
  practiceName: string;
  callToAction?: string;
  /** The practice's saved public number. */
  phone?: string | null;
}

const MAX_SENT = 220;

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9“"(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 30 && s.length < MAX_SENT && !/^(fig|table|ref|doi|et al)/i.test(s) && !/https?:\/\//.test(s));
}

/** Sentences scored by topic-word overlap; keeps original order within each source. */
export function rankSentences(topic: string, sources: SourcePassage[], limit: number): Array<{ s: string; src: number }> {
  const words = new Set(topic.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  const scored = sources.flatMap((p, src) =>
    splitSentences(p.content).map((s, i) => {
      const tokens = s.toLowerCase().match(/[a-z]{4,}/g) ?? [];
      const overlap = tokens.filter((t) => words.has(t)).length;
      return { s, src, score: overlap * 2 + (src === 0 ? 1 : 0) - i * 0.05 };
    }),
  );
  const seen = new Set<string>();
  return scored
    .sort((a, b) => b.score - a.score)
    .filter((x) => (seen.has(x.s.slice(0, 60)) ? false : (seen.add(x.s.slice(0, 60)), true)))
    .slice(0, limit);
}

const toHashtag = (w: string) => `#${w.replace(/[^a-z0-9]/gi, "")}`;

function titleCase(s: string): string {
  return s.replace(/\s+/g, " ").trim().replace(/^\w/, (c) => c.toUpperCase());
}

export function extractiveDraft(req: DraftRequest): ContentBody {
  const spec = FORMATS[req.format];
  const frameCount = spec.frames ? Math.min(spec.frames.max, Math.max(spec.frames.min, 5)) : 0;
  const picked = rankSentences(req.topic, req.sources, Math.max(6, frameCount + 3));
  const sentences = picked.map((p) => p.s);
  const cta = req.callToAction ?? (req.audience === "patients" ? contactLine({ format: req.format, phone: req.phone }) : `Refer with confidence to ${req.practiceName}.`);
  const title = titleCase(req.topic);
  const hook = req.audience === "patients" ? `${title}: what to expect` : `${title}: key points from the evidence`;

  const frames =
    frameCount > 0
      ? Array.from({ length: frameCount }, (_, i) => {
          if (i === 0) return { heading: hook, body: sentences[0] ?? "", seconds: 4 };
          if (i === frameCount - 1) return { heading: "Next step", body: cta, seconds: 4 };
          return { heading: `${i}.`, body: sentences[i] ?? sentences[i % Math.max(1, sentences.length)] ?? "", seconds: 5 };
        })
      : [];

  const sections = [
    { heading: "In brief", body: sentences.slice(0, 2).join(" ") },
    { heading: "What the evidence says", body: sentences.slice(2, 5).join(" ") },
    { heading: "Next step", body: cta },
  ].filter((s) => s.body);

  const caption = captionWithin(spec.captionLimit, { opening: hook, must: [], extra: sentences.slice(0, 3), closing: cta });
  if (req.format === "tv_video") for (const f of frames) f.seconds = screenSeconds(f);
  const tagWords = [...new Set((req.topic.toLowerCase().match(/[a-z]{4,}/g) ?? []).slice(0, 3))];
  return {
    title,
    hook,
    caption,
    hashtags: [...tagWords.map(toHashtag), "#dentist", "#dentalhealth"].slice(0, 6),
    altText: `Graphic titled "${hook}" from ${req.practiceName}.`,
    frames,
    sections,
    callToAction: cta,
  };
}

/**
 * How to write for people weighing elective private treatment: lead with the life they want, keep it
 * honest and balanced. Shared by every patient-facing prompt; the compliance checker still has the last word.
 */
export const PATIENT_APPEAL = [
  "Write like a great health copywriter, not a brochure. Lead with what the patient wants to feel or do (eat what they like, smile in photos, feel confident at work), then explain the treatment simply.",
  "Hook: the first line is under 10 words, a relatable moment or gentle question (e.g. \"Hiding your smile in photos?\"). No fear, no shame, no clickbait.",
  "Carousels and Reels follow: hook, the everyday problem, what the treatment involves in plain words, what to expect (time, comfort described honestly), a balanced line on suitability, risks or alternatives, then the invitation.",
  "Use \"you\", short sentences and concrete details. One idea per frame.",
  "Treatment angles, only where the sources support them: implants (eating, speaking, stability; alternatives such as bridges or dentures); clear aligners (discreet, fits around work, retainers afterwards); whitening (dentist-supervised and safer than shop kits; sensitivity can happen; fillings and crowns don't whiten); composite bonding (little or no drilling, can chip or stain, needs upkeep); veneers (change shape and colour; usually involve removing some enamel, so not reversible; alternatives exist).",
  "A caption about a treatment always has one line on a risk or limit, and one on who it suits or the other options.",
  "End with a warm, specific invitation such as booking a consultation to see if it's right for them. Don't assume the reader is already a patient: never say \"next visit\" or \"next check-up\". Never urgency, countdowns, discounts or prizes. Never invent reviews, testimonials, results or numbers.",
].join("\n");

export function buildPrompt(req: DraftRequest): { system: string; user: string } {
  const spec = FORMATS[req.format];
  const v = req.voice;
  const system = [
    `You write ${spec.label} content for ${req.practiceName}, a UK dental practice.`,
    `Write about exactly what TOPIC asks. If the sources don't cover it, say less rather than change the subject.`,
    `Use ONLY facts stated in the numbered SOURCES. If the sources don't support a claim, leave it out. Never invent statistics.`,
    `Audience: ${req.audience === "patients" ? "patients (plain English, reading age " + (v.readingAge ?? 12) + ")" : "referring dentists (clinical register)"}.`,
    `Voice: ${v.formality ?? "warm_professional"}, first person "${v.person ?? "we"}", ${v.spelling ?? "en-GB"} spelling.`,
    v.do?.length ? `Always: ${v.do.join("; ")}.` : "",
    v.avoid?.length ? `Never: ${v.avoid.join("; ")}.` : "",
    `UK rules: no superlatives (best, leading), no guarantees, no "painless", no prescription-only medicine names (e.g. Botox), no "specialist" unless on a GDC specialist list, no pressure selling.`,
    req.audience === "patients" ? PATIENT_APPEAL : "",
    `Reply with JSON only matching: {"title":str,"hook":str,"caption":str,"hashtags":[str],"altText":str,"frames":[{"heading":str,"body":str,"seconds":num}],"sections":[{"heading":str,"body":str}],"callToAction":str}.`,
    spec.frames ? `frames: ${spec.frames.min}-${spec.frames.max} items, each body under 160 characters.` : `frames: [].`,
    spec.captionLimit ? `caption under ${spec.captionLimit} characters.` : `caption: "".`,
    isDocumentFormat(req.format) ? `sections: 3-6, each body 40-120 words.` : `sections: 1-3 short items.`,
  ]
    .filter(Boolean)
    .join("\n");
  const user = [
    `TOPIC: ${req.topic}`,
    req.callToAction ? `CALL TO ACTION (use word for word): ${req.callToAction}` : "",
    "SOURCES:",
    ...req.sources.map((s, i) => `[${i + 1}] ${s.documentTitle}${s.heading ? ` — ${s.heading}` : ""}\n${s.content.slice(0, 2500)}`),
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system, user };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Validate untrusted model output into a ContentBody (never trust shape). */
export function parseDraft(raw: string, format: ContentFormat): ContentBody {
  const json = raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
  const o = JSON.parse(json) as Record<string, unknown>;
  const spec = FORMATS[format];
  const frames = Array.isArray(o.frames)
    ? (o.frames as Record<string, unknown>[]).slice(0, spec.frames?.max ?? 0).map((f) => ({
        heading: str(f.heading, 90),
        body: str(f.body, 220),
        seconds: typeof f.seconds === "number" ? Math.min(15, Math.max(2, f.seconds)) : 5,
      }))
    : [];
  if (format === "tv_video") for (const f of frames) f.seconds = Math.max(f.seconds, screenSeconds(f));
  return {
    title: str(o.title, 120),
    hook: str(o.hook, 160),
    caption: str(o.caption, spec.captionLimit || 0),
    hashtags: Array.isArray(o.hashtags) ? (o.hashtags as unknown[]).map((h) => str(h, 40)).filter((h) => /^#\w+$/.test(h)).slice(0, 10) : [],
    altText: str(o.altText, 300),
    frames,
    sections: Array.isArray(o.sections) ? (o.sections as Record<string, unknown>[]).slice(0, 8).map((s) => ({ heading: str(s.heading, 90), body: str(s.body, 1200) })) : [],
    callToAction: str(o.callToAction, 160),
  };
}

export function citationsFrom(sources: SourcePassage[]): Citation[] {
  return sources.map((s) => ({ documentTitle: s.documentTitle, heading: s.heading, location: s.location, evidenceLevel: s.evidenceLevel }));
}

/** Hashtags run words together, so pull the claim words apart before checking them. */
const TAG_WORDS = /(best|leading|number ?one|no1|top|painfree|painless|guaranteed?|botox|antiwrinkle|specialists?|miracle|perfect|free|instant|testimonials?|reviews?|implants?|veneers?|bonding|whitening|invisalign|sale|offer|discount)/gi;
export const readableTag = (h: string) => h.replace(TAG_WORDS, " $1 ").replace(/antiwrinkle/i, "anti-wrinkle injections");

/** All visible text of a draft, for compliance scanning. */
export function draftText(b: ContentBody): string {
  return [b.title, b.hook, b.caption, b.callToAction, b.altText, ...b.frames.flatMap((f) => [f.heading, f.body]), ...b.sections.flatMap((s) => [s.heading, s.body]), (b.hashtags ?? []).map(readableTag).join("\n")].join("\n");
}

/** "Switch wording": the same draft with each flagged sentence replaced by its compliant version. */
export function compliantBody(b: ContentBody, region: Region, needsBalance: boolean, captionLimit = 2200): ContentBody {
  const used = new Set<string>();
  const fix = (s: string, max: number) => (s ? compliantText(s, region, new Set()).slice(0, max) : s);
  const body: ContentBody = {
    ...b,
    title: fix(b.title, 120),
    hook: fix(b.hook, 160),
    caption: b.caption ? compliantText(b.caption, region, used).slice(0, captionLimit) : b.caption,
    callToAction: fix(b.callToAction, 160),
    altText: fix(b.altText, 300),
    frames: b.frames.map((f) => ({ ...f, heading: fix(f.heading, 90), body: fix(f.body, 220) })),
    sections: b.sections.map((s) => ({ ...s, heading: fix(s.heading, 90), body: compliantText(s.body, region, new Set()).slice(0, 1200) })),
    hashtags: (b.hashtags ?? []).filter((h) => compliantText(readableTag(h), region) === readableTag(h).trim()),
  };
  if (needsBalance) {
    const add = (s: string, max: number) => (s.length + BALANCE_LINE.length + 1 <= max ? `${s} ${BALANCE_LINE}`.trim() : null);
    const cap = body.caption ? add(body.caption, captionLimit) : null;
    if (cap) body.caption = cap;
    const i = Math.max(0, body.frames.length - 2);
    const fr = body.frames[i] && add(body.frames[i].body, 220);
    if (fr) body.frames[i] = { ...body.frames[i], body: fr };
    const last = body.sections.at(-1);
    const sec = last && !body.frames.length ? add(last.body, 1200) : null;
    if (sec) body.sections[body.sections.length - 1] = { ...last!, body: sec };
  }
  return body;
}
