import type { ContentFormat, PaperSize } from "./formats";
import type { EverydayKind } from "./everyday";
import { classifyTopic, LIBRARY, subjectOf, type Category } from "./library";

/**
 * Single-command orchestrator: turns one plain-English request into a plan of
 * deliverables. Deterministic (works in sandbox and is unit-tested); a live
 * LLM may refine the topic wording, but the plan structure always comes from here.
 */

export type Aesthetic = "modern_editorial" | "vibrant_clinic" | "warm_family" | "luxury_minimalist";

export const AESTHETICS: Record<Aesthetic, { label: string; blurb: string }> = {
  modern_editorial: { label: "Modern Editorial", blurb: "Clean grid, confident type, crisp accents" },
  vibrant_clinic: { label: "Vibrant Clinic", blurb: "Bold gradients and bright, friendly energy" },
  warm_family: { label: "Warm Family", blurb: "Soft shapes, warm tones, approachable" },
  luxury_minimalist: { label: "Luxury Minimalist", blurb: "Quiet luxury, fine lines, lots of space" },
};

export interface Deliverable {
  format: ContentFormat;
  count: number;
  paperSize?: PaperSize;
}

export interface CommandPlan {
  topic: string;
  category: Category;
  /** About the practice itself, not a treatment. */
  everyday: EverydayKind | null;
  /** False when the request names nothing the built-in library covers. */
  matched: boolean;
  deliverables: Deliverable[];
  aesthetic: Aesthetic | null;
  photos: "latest" | "none" | "auto";
  schedule: { days: number[]; hour: number; minute: number } | null;
  wantsQr: boolean;
  audience: "patients" | "referring_dentists";
  summary: string;
}

const NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, couple: 2, few: 3 };
const DAY: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const FORMAT_LABEL: Record<ContentFormat, [string, string]> = {
  social_post: ["post", "posts"],
  carousel: ["carousel", "carousels"],
  story: ["story", "stories"],
  reel: ["Reel", "Reels"],
  tv_video: ["waiting-room TV slide", "waiting-room TV slides"],
  leaflet: ["leaflet", "leaflets"],
  newsletter: ["newsletter", "newsletters"],
  gbp_post: ["Google Business Profile post", "Google Business Profile posts"],
  follow_up_email: ["follow-up email", "follow-up emails"],
};

function countBefore(text: string, idx: number): number | null {
  const before = text.slice(Math.max(0, idx - 32), idx).trim().split(/\s+/).slice(-3);
  for (const w of before.reverse()) {
    if (/^\d{1,2}$/.test(w)) return Math.min(10, Number(w));
    if (NUM[w] !== undefined) return NUM[w];
  }
  return null;
}

function parseSchedule(t: string): CommandPlan["schedule"] {
  const wantsSchedule = /\b(schedule|post (them|it)|publish|go out|every|daily|weekdays?|mon|tue|wed|thu|fri|sat|sun)\w*\b/.test(t);
  if (!wantsSchedule) return null;
  let days: number[] = [];
  if (/\b(every ?day|daily)\b/.test(t)) days = [0, 1, 2, 3, 4, 5, 6];
  else if (/\bweekdays?\b/.test(t)) days = [1, 2, 3, 4, 5];
  else {
    for (const m of t.matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)(?:day|s|nesday|sday|urday|rsday)?\b/g)) days.push(DAY[m[1]]);
    days = [...new Set(days)].sort();
  }
  let hour = 18;
  let minute = 30;
  const tm = t.match(/\b(?:at\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/) ?? t.match(/\bat\s*(\d{1,2}):(\d{2})\b/);
  if (tm) {
    hour = Number(tm[1]) % 12 + (tm[3] === "pm" ? 12 : 0);
    if (!tm[3]) hour = Number(tm[1]);
    minute = tm[2] ? Number(tm[2]) : 0;
  } else if (/\bmorning\b/.test(t)) [hour, minute] = [9, 0];
  else if (/\blunch(time)?\b/.test(t)) [hour, minute] = [12, 30];
  else if (/\bevening\b/.test(t)) [hour, minute] = [18, 30];
  if (!days.length) days = [1, 3, 5];
  return { days, hour: Math.min(23, hour), minute: Math.min(59, minute) };
}

/** The request without "please make a post about", so a post about the team keeps the words that were typed. */
function wordsAsked(original: string): string {
  const t = original
    .replace(/^.*\b(?:posts?|carousels?|stor(?:y|ies)|reels?|videos?|leaflets?|posters?|flyers?|newsletters?|slides?|emails?)\b\s*:?\s*(?:(?:all )?(?:about|introducing|explaining|saying|that says))\s+/i, "")
    .replace(/^(please\s+)?((can|could) you\s+)?((make|create|write|design|draft|build|prepare|do|give me|i(?:'d| would) like|i want|we need)\s+)?/i, "")
    .replace(/^(me\s+)?((an?|one|two|three|some|\d+|the)\s+)?((instagram|facebook|linkedin|social|short|quick|a4|a5|waiting[- ]?room|tv)\s+)*(posts?|carousels?|stor(?:y|ies)|reels?|videos?|leaflets?|posters?|flyers?|newsletters?|slides?|emails?)\s+(about|on|for|to|that says|saying|introducing|explaining|with)?\s*/i, "")
    .replace(/[,.;]?\s+(and )?(schedule|post it|publish)\b.*$/i, "")
    .replace(/[.!\s]+$/, "")
    .trim();
  const s = (t.length >= 3 ? t : original).slice(0, 120);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function extractTopic(original: string, category: Category, keepWords: boolean): string {
  if (keepWords) return wordsAsked(original);
  const m = original.match(/\b(?:about|explaining|on|covering|for|promoting|around)\s+(.+?)(?=\s+(?:using|with my|with our|and schedule|and post|schedule|matching|for (?:mon|tue|wed|thu|fri|sat|sun|every|week))\b|[.,;!?]|$)/i);
  let topic = m?.[1]?.trim() ?? "";
  topic = topic.replace(/\b(an?|the|my|our)\b\s*/gi, "").replace(/\s+/g, " ").trim();
  if (topic.length < 3 || /^(instagram|facebook|reception|patients?|social)$/i.test(topic)) topic = LIBRARY[category].label;
  return topic.charAt(0).toUpperCase() + topic.slice(1, 120);
}

export function parseCommand(input: string): CommandPlan {
  const original = input.trim().slice(0, 1000);
  const t = original.toLowerCase();
  const subject = subjectOf(original);
  const category = subject?.category ?? classifyTopic(t);
  const deliverables: Deliverable[] = [];
  const add = (format: ContentFormat, count = 1, paperSize?: PaperSize) => {
    const existing = deliverables.find((d) => d.format === format);
    if (existing) existing.count = Math.max(existing.count, count);
    else deliverables.push({ format, count, ...(paperSize ? { paperSize } : {}) });
  };
  const find = (re: RegExp, format: ContentFormat, paper?: PaperSize) => {
    const m = re.exec(t);
    if (m) add(format, countBefore(t, m.index) ?? 1, paper);
  };

  find(/\bcarousels?\b/, "carousel");
  find(/\b(reels?|short videos?|tiktoks?|video clips?)\b/, "reel");
  find(/\bstor(y|ies)\b/, "story");
  find(/\b(waiting[- ]?room|tv|television|screen|display)\b/, "tv_video");
  const paper: PaperSize = /\ba4\b/.test(t) ? "A4" : /\b(us )?letter\b/.test(t) ? "LETTER" : "A5";
  find(/\b(leaflets?|flyers?|brochures?|handouts?|posters?)\b/, "leaflet", paper);
  find(/\b(newsletters?|email|mailer)\b/, "newsletter");
  const postMatch = /\b(\d{1,2}|a|one|two|three|four|five|six|seven|couple of|few)?\s*(?:\w+\s){0,2}(posts?|social posts?|instagram posts?|facebook posts?|linkedin posts?)\b/.exec(t);
  const schedule = parseSchedule(t);
  if (postMatch && !/\bcarousel\b/.test(t.slice(Math.max(0, postMatch.index - 15), postMatch.index + postMatch[0].length))) {
    let n = countBefore(t, postMatch.index + postMatch[0].indexOf(postMatch[2])) ?? 1;
    if (/\b(a|one) week of\b/.test(t)) n = schedule?.days.length ?? 3;
    add("social_post", Math.min(7, Math.max(1, n)));
  } else if (/\b(a|one) week of\b/.test(t)) add("social_post", schedule?.days.length ?? 3);
  if (/\b(pack|kit|campaign|bundle)\b/.test(t) && deliverables.length === 0) {
    add("carousel");
    add("story");
    add("tv_video");
    add("leaflet", 1, paper);
  }
  if (deliverables.length === 0) {
    add("social_post");
    add("story");
  }

  const aesthetic: Aesthetic | null = /\beditorial\b/.test(t)
    ? "modern_editorial"
    : /\b(vibrant|bold|colou?rful|bright|punchy)\b/.test(t)
      ? "vibrant_clinic"
      : /\b(warm|family|friendly|soft)\b/.test(t)
        ? "warm_family"
        : /\b(luxury|premium|elegant|minimal(ist)?)\b/.test(t)
          ? "luxury_minimalist"
          : null;
  const photos: CommandPlan["photos"] = /\b(no photos?|without photos?|text[- ]only|typographic|graphic only)\b/.test(t)
    ? "none"
    : /\b(my|our|latest|recent|new)\b[\w\s-]{0,20}\b(photos?|pictures?|images?|cases?|before[- ]and[- ]after)\b/.test(t)
      ? "latest"
      : "auto";
  const audience = /\b(referring|referrals?|gdps?|colleagues|dentists who refer)\b/.test(t) ? "referring_dentists" : "patients";
  const wantsQr = /\bqr\b/.test(t) || deliverables.some((d) => d.format === "leaflet" || d.format === "tv_video");
  const topic = extractTopic(original, category, !subject || subject.everyday !== null);

  const parts = deliverables.map((d) => `${d.count > 1 ? `${d.count} ` : "a "}${FORMAT_LABEL[d.format][d.count > 1 ? 1 : 0]}${d.format === "leaflet" ? ` (${d.paperSize === "LETTER" ? "US Letter" : d.paperSize})` : ""}`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  const sched = schedule ? ` Scheduled ${schedule.days.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]).join("/")} at ${String(schedule.hour).padStart(2, "0")}:${String(schedule.minute).padStart(2, "0")}.` : "";
  return {
    topic,
    category, everyday: subject?.everyday ?? null, matched: subject !== null,
    deliverables,
    aesthetic,
    photos,
    schedule,
    wantsQr,
    audience,
    summary: `Making ${list} about ${topic.toLowerCase()}${photos === "latest" ? " with your latest photos" : ""}.${sched}`,
  };
}

/** UTC times for the next `count` slots matching a weekly schedule (UK local clock). */
export function slotsForSchedule(s: NonNullable<CommandPlan["schedule"]>, count: number, now: Date, ukOffset: (d: Date) => number): Date[] {
  const out: Date[] = [];
  for (let day = 0; day < 60 && out.length < count; day++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + day));
    if (!s.days.includes(d.getUTCDay())) continue;
    const slot = new Date(d.getTime() + (s.hour * 60 + s.minute - ukOffset(d)) * 60_000);
    if (slot.getTime() > now.getTime() + 15 * 60_000) out.push(slot);
  }
  return out;
}

// ---------------------------------------------------------------------------
// "Tweak with a prompt"
// ---------------------------------------------------------------------------

export interface TweakPlan {
  aesthetic?: Aesthetic;
  colour?: string;
  swapPhoto?: boolean;
  removePhoto?: boolean;
  shorter?: boolean;
  headline?: string;
  callToAction?: string;
  regenerate?: boolean;
  understood: string[];
}

const COLOURS: Record<string, string> = {
  blue: "#1D4ED8", navy: "#1E3A5F", teal: "#0F766E", green: "#15803D", mint: "#0E9F6E", purple: "#6D28D9", pink: "#DB2777",
  coral: "#E4572E", orange: "#EA580C", red: "#B91C1C", gold: "#B08D57", black: "#111111", grey: "#4B5563", gray: "#4B5563",
};

export function parseTweak(input: string): TweakPlan {
  const original = input.trim().slice(0, 300);
  const t = original.toLowerCase();
  const p: TweakPlan = { understood: [] };
  if (/\b(warm(er)?|friendl(y|ier)|softer|family)\b/.test(t)) (p.aesthetic = "warm_family"), p.understood.push("warmer style");
  else if (/\b(bold(er)?|vibrant|brighter|colou?rful|punch(y|ier)|more energy)\b/.test(t)) (p.aesthetic = "vibrant_clinic"), p.understood.push("bolder style");
  else if (/\b(luxur(y|ious)|premium|elegant|classier|minimal(ist)?|calmer)\b/.test(t)) (p.aesthetic = "luxury_minimalist"), p.understood.push("luxury style");
  else if (/\b(editorial|cleaner|modern|magazine)\b/.test(t)) (p.aesthetic = "modern_editorial"), p.understood.push("editorial style");
  for (const [name, hex] of Object.entries(COLOURS)) {
    if (new RegExp(`\\b${name}\\b`).test(t)) {
      p.colour = hex;
      p.understood.push(`${name} accent`);
      break;
    }
  }
  if (/\b(no|remove|without|drop)\b.{0,10}\b(photo|picture|image)\b/.test(t)) (p.removePhoto = true), p.understood.push("no photo");
  else if (/\b(swap|change|different|another|new|other)\b.{0,12}\b(photo|picture|image|case)\b/.test(t)) (p.swapPhoto = true), p.understood.push("different photo");
  if (/\b(shorter|less text|more concise|trim|simpler|fewer words)\b/.test(t)) (p.shorter = true), p.understood.push("shorter copy");
  const h = original.match(/\b(?:headline|title|heading)\s*(?:to|:|=|should be|says?)\s*["“']?(.+?)["”']?\s*$/i);
  if (h) (p.headline = h[1].slice(0, 90)), p.understood.push("new headline");
  const c = original.match(/\b(?:call to action|cta|button)\s*(?:to|:|=|should be|says?)\s*["“']?(.+?)["”']?\s*$/i);
  if (c) (p.callToAction = c[1].slice(0, 120)), p.understood.push("new call to action");
  if (!p.understood.length) (p.regenerate = true), p.understood.push("fresh variation");
  return p;
}

// ---------------------------------------------------------------------------
// Autopilot weekly pack + cloud folder auto-detection
// ---------------------------------------------------------------------------

const SEASONAL: Array<[Category, string]> = [
  ["preventive", "New year, healthier smile habits"], // Jan
  ["hygiene", "Gum health and bleeding gums"],
  ["preventive", "Sugar swaps for healthier teeth"],
  ["whitening", "Professional whitening before summer"],
  ["hygiene", "National Smile Month: cleaning between teeth"],
  ["orthodontics", "Straightening teeth as an adult"],
  ["preventive", "Protecting teeth on holiday"],
  ["preventive", "Back-to-school dental check-ups"],
  ["implants", "Replacing a missing tooth"],
  ["preventive", "Halloween sweets and your teeth"],
  ["hygiene", "Mouth health awareness: checking your mouth"],
  ["bonding", "Smile confidence for the festive season"], // Dec
];

/** Three varied topics for this week's goodwill pack, led by the seasonal theme. */
export function weeklyTopics(now: Date, recentCategories: Category[]): Array<{ category: Category; topic: string }> {
  const [cat, topic] = SEASONAL[now.getUTCMonth()];
  const picks: Array<{ category: Category; topic: string }> = [{ category: cat, topic }];
  const pool: Category[] = ["hygiene", "preventive", "implants", "whitening", "orthodontics", "bonding"];
  for (const c of [...recentCategories, ...pool]) {
    if (picks.length >= 3) break;
    if (!picks.some((p) => p.category === c)) picks.push({ category: c, topic: LIBRARY[c].label });
  }
  return picks;
}

const FOLDER_HINT = /(clinical|cases?|before|after|b ?& ?a|marketing|smile|photos?|portfolio|consent|chairside)/i;

/** Ranks a drive's top-level folders by how likely they hold consented clinical photos. */
export function suggestWatchFolders<T extends { name: string }>(folders: T[]): T[] {
  const score = (n: string) => (n.match(new RegExp(FOLDER_HINT.source, "gi"))?.length ?? 0) + (/consent/i.test(n) ? 2 : 0);
  return folders.filter((f) => FOLDER_HINT.test(f.name)).sort((a, b) => score(b.name) - score(a.name));
}

/** Treatment tags from a file or folder name (drives auto-tagging on sync). */
export function tagsFromName(name: string): string[] {
  const t = name.toLowerCase();
  const tags = new Set<string>();
  const cat = classifyTopic(t);
  if (cat !== "preventive" || /\b(check|prevent|fluoride|child)/.test(t)) tags.add(cat);
  if (/\bveneers?\b/.test(t)) tags.add("veneers");
  if (/\b(aligner|invisalign)/.test(t)) tags.add("aligners");
  if (/\bbefore\b/.test(t)) tags.add("before");
  if (/\bafter\b/.test(t)) tags.add("after");
  return [...tags];
}

// ---------------------------------------------------------------------------
// Never expose the private knowledge base to practices or patients.
// ---------------------------------------------------------------------------

const INTERNAL = /\b(UCL|Eastman|seminar|lecture|lecturer|slide deck|slides? \d+|postgraduate (course|teaching)|treatment planning seminar)\b/i;

function scrubText(text: string): string {
  if (!INTERNAL.test(text)) return text;
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((s) => !INTERNAL.test(s))
    .join(" ")
    .trim();
}

/** Removes any sentence that mentions the private source material. */
export function scrubInternalRefs<T extends { title: string; hook: string; caption: string; callToAction: string; altText: string; frames: Array<{ heading: string; body: string }>; sections: Array<{ heading: string; body: string }> }>(b: T): T {
  return {
    ...b,
    title: scrubText(b.title) || "Patient guide",
    hook: scrubText(b.hook),
    caption: b.caption.split("\n\n").map(scrubText).filter(Boolean).join("\n\n"),
    callToAction: scrubText(b.callToAction),
    altText: scrubText(b.altText),
    frames: b.frames.map((f) => ({ ...f, heading: scrubText(f.heading) || "Good to know", body: scrubText(f.body) })),
    sections: b.sections.map((s) => ({ ...s, heading: scrubText(s.heading) || "Good to know", body: scrubText(s.body) })).filter((s) => s.body),
  };
}
