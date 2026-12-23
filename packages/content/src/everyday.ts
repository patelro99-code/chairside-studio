import { FORMATS, isDocumentFormat, type ContentBody, type ContentFormat } from "./formats";

/**
 * Posts about the practice itself: the people, the door, the hours. Nothing clinical, so no clinical sign-off.
 * The wording says only what is true of any practice. Names, times and other facts come from the person who asked:
 * they are in the title, or they get typed in.
 */

export type EverydayKind = "team" | "nervous" | "hours" | "finding_us" | "jobs" | "community";

const KINDS: Array<[EverydayKind, RegExp]> = [
  ["jobs", /\b(recruit\w*|vacanc\w*|we'?re hiring|now hiring|join (our|the) team|job)\b/i],
  ["team", /\b(meet|introduc\w+|welcom\w+|say(ing)? hello to|thank\w*|celebrat\w+|get(ting)? to know)\b.{0,40}\b(team|reception\w*|nurses?|staff|dentists?|hygienists?|therapists?|managers?|colleagues?|dr)\b|\b(reception|nursing|dental|our|whole|entire) team\b|\bbehind the scenes\b|\bwork anniversary\b/i],
  ["team", /\b[Mm]eet \p{Lu}\p{Ll}+/u],
  ["nervous", /\b(nervous|anxious|anxiety|phobi\w*|scared|fear of the dentist|afraid)\b/i],
  ["hours", /\b(open(ing)? (hours|times|late|early|on|until)|we'?re (open|closed)|closed (on|for|over)|bank holiday|late (night|evening)s?|christmas hours|holiday hours)\b/i],
  ["finding_us", /\b(parking|car park|find(ing)? us|how to get (here|to us)|step[- ]free|wheelchair|new (address|building|premises)|we'?re moving|directions)\b/i],
  ["community", /\b(charity|fundrais\w*|sponsor\w*|school visit|fun run|community|local (club|event|fair|market)|anniversary|birthday|christmas|new year|easter|diwali|eid|hanukkah)\b/i],
];

/** These are about the practice even when a treatment word turns up ("Meet our hygienist"). The rest give way to a treatment. */
const STRONG = new Set<EverydayKind>(["team", "jobs", "hours", "finding_us"]);
export const isStrongEveryday = (k: EverydayKind | null) => Boolean(k && STRONG.has(k));

export function everydayKind(topic: string | null | undefined): EverydayKind | null {
  for (const [k, re] of KINDS) if (re.test(topic ?? "")) return k;
  return null;
}

const COPY: Record<EverydayKind, { line: string; more: string[]; cta: string; tags: string[] }> = {
  team: { line: "A friendly face makes all the difference.", more: ["These are the people who look after you, from the first phone call to the moment you leave.", "Next time you're in, come and say hello."], cta: "Come and say hello.", tags: ["#meettheteam", "#dentalteam"] },
  nervous: { line: "If you feel nervous about coming in, you're not alone.", more: ["Tell us before your visit, or when you arrive, and we'll take things at your pace.", "You're welcome to bring someone with you, and to ask us to stop at any time."], cta: "Call us for a chat first.", tags: ["#nervouspatients", "#hereforyou"] },
  hours: { line: "Here's when you can reach us.", more: ["Please check before you travel, and call us if you're not sure."], cta: "Call us to book a time that suits you.", tags: ["#openinghours", "#localdentist"] },
  finding_us: { line: "Here's how to find us.", more: ["If you need a hand getting in, tell us before you visit and we'll help."], cta: "Call us if you need directions.", tags: ["#findus", "#localdentist"] },
  jobs: { line: "We're looking for someone to join us.", more: ["If you enjoy working with people, we'd like to hear from you."], cta: "Get in touch to find out more.", tags: ["#dentaljobs", "#jointheteam"] },
  community: { line: "Proud to be part of the neighbourhood.", more: ["Thank you to everyone who makes this a good place to work and to visit."], cta: "Come and say hello.", tags: ["#community", "#local"] },
};

export function everydayDraft(p: { format: ContentFormat; topic: string; kind: EverydayKind; practiceName: string; callToAction?: string }): ContentBody {
  const c = COPY[p.kind];
  const spec = FORMATS[p.format];
  const title = p.topic.trim().replace(/\s+/g, " ").replace(/^\w/, (x) => x.toUpperCase()).slice(0, 120);
  const cta = p.callToAction ?? c.cta;
  const beats = [{ heading: title, body: c.line }, ...c.more.map((body, i) => ({ heading: i ? p.practiceName : "Good to know", body })), { heading: "Next step", body: cta }];
  const want = spec.frames ? Math.min(spec.frames.max, Math.max(spec.frames.min, p.format === "social_post" ? 1 : 3)) : 0;
  const frames = Array.from({ length: want }, (_, i) => ({ ...(i === want - 1 && want > 1 ? beats.at(-1)! : beats[Math.min(i, beats.length - 2)]), seconds: 5 }));
  return {
    title,
    hook: title,
    caption: spec.captionLimit ? `${title}\n\n${[c.line, ...c.more].join(" ")}\n\n${cta}`.slice(0, spec.captionLimit) : "",
    hashtags: c.tags,
    altText: `Graphic from ${p.practiceName}: ${title}`.slice(0, 300),
    frames,
    sections: [{ heading: title, body: [c.line, ...c.more].join(" ") }, { heading: "Next step", body: cta }].slice(0, isDocumentFormat(p.format) ? 4 : 2),
    callToAction: cta,
  };
}

const COMMON = new Set("about after again also and any are because been before being best but can come could create days dental dentist dentists does each every explain explained explaining for from getting give good have help helping here how into its just know like looking made make making many meet more most much need needs new next now off one only our out over patient patients post practice should show some team tell than that the their them there these they things this those time times today tomorrow using very video want week weeks welcome what when where which while who why will with work would year your".split(" "));
const stem = (w: string) => w.replace(/(ations?|ings?|ers?|ies|es|s|ed|y)$/i, "").slice(0, 7);

/** Does the draft talk about what was asked? True when nothing in the request is distinctive enough to test. */
export function sticksToTopic(topic: string, b: ContentBody): boolean {
  const asked = [...new Set((topic.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []).filter((w) => !COMMON.has(w)).map(stem))].filter((w) => w.length >= 3);
  if (!asked.length) return true;
  const said = [b.title, b.hook, b.caption, ...b.frames.flatMap((f) => [f.heading, f.body]), ...b.sections.flatMap((s) => [s.heading, s.body])].join(" ").toLowerCase();
  return asked.some((w) => said.includes(w));
}
