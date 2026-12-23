import { captionWithin, contactLine } from "./contact";
import { PATIENT_APPEAL } from "./draft";
import { everydayKind, isStrongEveryday, type EverydayKind } from "./everyday";
import { FORMATS, isDocumentFormat, screenSeconds, type ContentBody, type ContentFormat } from "./formats";
import { IMPLANT_RISKS } from "./funnel";

/**
 * Tier 2 evidence library: patient-friendly copy written to mainstream UK
 * guidance (NHS / Delivering Better Oral Health, BSP, GDC/ASA advertising
 * rules). Used whenever the private seminar knowledge base has nothing on a
 * topic and no live LLM is configured, so practices never see an error state.
 * Every line is written to pass the UK compliance rules (tested).
 */

export type Category = "implants" | "bonding" | "whitening" | "hygiene" | "orthodontics" | "preventive";

interface Fact {
  /** Short heading used when the fact has a slide of its own. */
  heading: string;
  text: string;
  /** A side effect, risk or limit of the treatment. Every treatment piece keeps at least one. */
  limit?: true;
}

/** One subject within a category. A draft stays on one subject, so the body always answers the headline. */
interface Angle {
  /** Request wording that asks for this subject. */
  match?: RegExp;
  /** Only used when asked for, or for short pieces: a leaflet about the treatment starts with what it is. */
  short?: true;
  headlines: string[];
  /** Each hook names the section that answers it. */
  hooks: Array<{ text: string; section: string }>;
  /** The first fact is always used; the rest vary. */
  facts: Fact[];
  /** Finishes "Ask at reception … " on the waiting-room screen. Public pieces always use the category's reason, so anyone is invited to ask. */
  screenReason?: string;
}

interface CategoryCopy {
  label: string;
  keywords: RegExp;
  /** Finishes "Call us on … ". */
  reason: string;
  hashtags: string[];
  /** Who it suits, or the other options, longest first. Every caption about this treatment keeps one. Missing for everyday prevention. */
  suits?: string[];
  angles: Angle[];
  /** In reading order: what it is, is it for me, how long, risks, looking after it. */
  sections: Array<{ heading: string; body: string; leafletOnly?: true }>;
}

const F = {
  implantPost: { heading: "What an implant is", text: "A dental implant is a small titanium post that replaces the root of a missing tooth." },
  implantHealing: { heading: "Healing takes time", text: "Healing usually takes around three to six months while the bone bonds to the implant." },
  implantCheck: { heading: "We check first", text: "A thorough assessment, often including a 3D scan, helps us plan treatment safely." },
  implantSmoking: { heading: "What can affect healing", text: "Smoking and uncontrolled diabetes can affect how well implants heal.", limit: true },
  implantOptions: { heading: "There are other options", text: "Bridges and dentures are alternatives, and we'll talk through each option with you." },
  implantBrush: { heading: "Clean it every day", text: "Implants need the same daily brushing and cleaning between teeth as natural teeth." },
  implantReview: { heading: "Keep your reviews", text: "Regular reviews let us check the gum and bone around your implant." },
  implantGums: { heading: "Look after your gums", text: "Healthy gums help your implant last." },
  implantRaise: { heading: "What raises the risk", text: "Smoking, diabetes and gum disease raise the risk of problems.", limit: true },
  bondWhat: { heading: "What bonding is", text: "Composite bonding uses tooth-coloured material to reshape or repair teeth." },
  bondDrill: { heading: "Little or no drilling", text: "It usually needs little or no drilling of healthy tooth." },
  bondVisits: { heading: "One or two visits", text: "Treatment can often be completed in one or two visits." },
  bondChip: { heading: "It can stain and chip", text: "Bonding can stain and chip over time, so it may need polishing or repair.", limit: true },
  bondWhiten: { heading: "Whitening comes first", text: "Any whitening is usually done first, because bonding won't change colour." },
  bondCheck: { heading: "We check first", text: "A healthy mouth is checked before cosmetic treatment begins." },
  whiteLaw: { heading: "Who can whiten teeth", text: "In the UK, tooth whitening can only legally be provided by a dental professional." },
  whiteCheck: { heading: "We check your mouth first", text: "We examine your teeth and gums first to make sure whitening is suitable." },
  whiteTrays: { heading: "Trays made to fit", text: "Custom-fitted trays help keep the gel on your teeth and off your gums." },
  whiteWear: { heading: "How you use them", text: "You wear the trays with a prescribed gel for a set time, following our instructions." },
  whiteLimit: { heading: "What to expect", text: "Some people notice temporary sensitivity, which usually settles. Results vary and fade gradually, and crowns, fillings and bonding won't change colour.", limit: true },
  gumBleed: { heading: "What bleeding can mean", text: "Bleeding when you brush can be an early sign of gum inflammation." },
  gumCommon: { heading: "It can often be managed", text: "Gum disease is very common and can often be managed with good home care and professional cleaning." },
  gumBetween: { heading: "Clean between your teeth", text: "Interdental brushes clean between teeth where a toothbrush can't reach." },
  gumSmoking: { heading: "Smoking hides the signs", text: "Smoking increases the risk of gum disease and can hide early signs such as bleeding.", limit: true },
  gumBrush: { heading: "Brush twice a day", text: "Brush twice a day for two minutes with a fluoride toothpaste." },
  gumSpit: { heading: "Spit, don't rinse", text: "Spit, don't rinse, after brushing so the fluoride keeps working." },
  gumTeach: { heading: "Ask to be shown how", text: "Your hygienist can show you techniques that suit your mouth." },
  visitWhat: { heading: "What happens", text: "Your hygienist removes hardened deposits, checks your gums and tailors advice to you." },
  visitAfter: { heading: "How it may feel after", text: "Teeth can feel sensitive for a day or two afterwards, and gums may bleed a little if they are inflamed.", limit: true },
  visitOften: { heading: "How often to come", text: "How often you need to come depends on your gum health." },
  orthoAdults: { heading: "Adults can have it too", text: "Orthodontic treatment can be suitable for adults as well as children." },
  orthoWear: { heading: "Wear them most of the day", text: "Clear aligners are designed to be worn for around 22 hours a day." },
  orthoCheck: { heading: "We check first", text: "A full assessment, including your gum health, comes before any treatment." },
  orthoRetain: { heading: "Teeth can move back", text: "Teeth naturally tend to move back, so retainers are worn long term.", limit: true },
  orthoTender: { heading: "What to expect", text: "Teeth can feel tender when you change aligners, speech may be affected for a few days, and results depend on wearing the aligners as directed.", limit: true },
  orthoClean: { heading: "Keep everything clean", text: "Keeping teeth and aligners clean during treatment protects your enamel." },
  orthoLength: { heading: "How long it takes", text: "We'll explain the expected length of treatment and the options available." },
  prevBrush: { heading: "Brush twice a day", text: "Brush twice a day with a fluoride toothpaste, last thing at night and one other time." },
  prevSpit: { heading: "Spit, don't rinse", text: "Spit out after brushing but don't rinse, so the fluoride keeps protecting your teeth." },
  prevOften: { heading: "How often matters most", text: "How often you have sugary food and drinks matters more than how much." },
  prevMeals: { heading: "Keep sugar to mealtimes", text: "Keeping sugary snacks to mealtimes gives teeth time to recover." },
  prevWater: { heading: "Between meals", text: "Choose water or milk between meals." },
  prevEarly: { heading: "Spot problems early", text: "Regular check-ups help spot problems early, when they're simpler to treat." },
  prevRisk: { heading: "How often to come", text: "Your dentist will recommend how often you need a check-up based on your risk." },
  prevExam: { heading: "What we look at", text: "Your dentist examines your teeth, gums and mouth, and may take X-rays." },
} satisfies Record<string, Fact>;

export const LIBRARY: Record<Category, CategoryCopy> = {
  implants: {
    label: "Dental implants",
    keywords: /\b(implant|osseo|abutment|missing tooth|missing teeth|denture|crown on implant)\w*/i,
    reason: "to ask about dental implants",
    hashtags: ["#dentalimplants", "#missingtooth", "#implantcare"],
    suits: [F.implantOptions.text],
    angles: [
      {
        headlines: ["Replacing a missing tooth, step by step", "Is an implant right for you?"],
        hooks: [{ text: "What actually happens during implant treatment?", section: "What is an implant?" }, { text: "A missing tooth affects more than your smile.", section: "What is an implant?" }],
        facts: [F.implantPost, F.implantHealing, F.implantCheck, F.implantSmoking, F.implantOptions],
      },
      {
        match: /\b(car(e|ing) (for|of)|after ?care|look(ing)? after|clean\w*|maintenance|maintain\w*|life with|living with|hygiene)\b/i,
        short: true,
        headlines: ["Life with a dental implant", "Caring for your new implant"],
        hooks: [{ text: "Implants need daily care too.", section: "Looking after it" }],
        facts: [F.implantBrush, F.implantReview, F.implantGums, F.implantRaise],
        screenReason: "if you have a question about your implant",
      },
    ],
    sections: [
      { heading: "What is an implant?", body: "An implant is a small titanium post placed in the jawbone to replace the root of a missing tooth. Once it has healed, a crown, bridge or denture is attached to it." },
      { heading: "Is it right for me?", body: "We check your general health, gums and bone with an examination and usually a scan. Smoking, gum disease and some medical conditions can affect the result, and we'll discuss alternatives such as bridges or dentures." },
      { heading: "How long does it take?", body: "Most treatment takes three to six months from placement to the final tooth, because the bone needs time to bond to the implant. Some cases need bone grafting first, which adds time." },
      { heading: "Risks and limitations", body: IMPLANT_RISKS, leafletOnly: true },
      { heading: "Looking after it", body: "Brush twice daily, clean between teeth with interdental brushes and keep your regular reviews. Healthy gums help your implant last." },
    ],
  },
  bonding: {
    label: "Composite bonding",
    keywords: /\b(bonding|composite|edge bonding|chipped|chip|veneer)\w*/i,
    reason: "to ask about composite bonding",
    hashtags: ["#compositebonding", "#smiledesign", "#cosmeticdentistry"],
    suits: ["We'll explain all your options before you decide."],
    angles: [
      {
        headlines: ["Composite bonding explained", "Small changes, carefully planned", "Bonding: what to expect"],
        hooks: [{ text: "How is composite bonding done?", section: "How is it done?" }, { text: "Bonding is planned around your natural teeth.", section: "How is it done?" }],
        facts: [F.bondWhat, F.bondDrill, F.bondVisits, F.bondChip, F.bondWhiten, F.bondCheck],
      },
      {
        match: /\b(chip\w*|uneven|worn|repair\w*)\b/i,
        headlines: ["Repairing chipped teeth"],
        hooks: [{ text: "Chipped or uneven edges? There may be a conservative option.", section: "What is bonding?" }],
        facts: [F.bondWhat, F.bondDrill, F.bondVisits, F.bondChip, F.bondCheck],
      },
    ],
    sections: [
      { heading: "What is bonding?", body: "Composite bonding adds tooth-coloured resin to the surface of teeth to repair chips, close small gaps or improve shape. It is shaped by hand and polished to blend in." },
      { heading: "How is it done?", body: "After a health check and planning, the tooth surface is prepared and the composite is applied in layers and set with a light. Most cases need little or no removal of healthy tooth." },
      { heading: "How long does it last?", body: "Bonding can last several years with good care, but it can stain or chip. Regular polishing and occasional repairs help keep it looking good." },
      { heading: "Things to consider", body: "If you plan to whiten, we usually do that first so the bonding can be matched to your new shade. We'll explain all your options before you decide." },
    ],
  },
  whitening: {
    label: "Teeth whitening",
    keywords: /\b(whiten|whitening|bleach|stain|shade)\w*/i,
    reason: "to ask about teeth whitening",
    hashtags: ["#teethwhitening", "#brightersmile", "#safewhitening"],
    suits: [F.whiteCheck.text],
    angles: [
      {
        headlines: ["Professional whitening, explained", "Brighter teeth, safely", "Whitening: your questions answered"],
        hooks: [{ text: "Thinking about whitening?", section: "How it works" }],
        facts: [F.whiteTrays, F.whiteLaw, F.whiteCheck, F.whiteWear, F.whiteLimit],
      },
      {
        match: /\b(check-?up|why|safe\w*|legal\w*|law)\b/i,
        headlines: ["Why whitening starts with a check-up"],
        hooks: [{ text: "In the UK, whitening is a dental treatment.", section: "Why see a dentist?" }, { text: "Why does whitening need a dentist?", section: "Why see a dentist?" }],
        facts: [F.whiteCheck, F.whiteLaw, F.whiteTrays, F.whiteLimit],
      },
    ],
    sections: [
      { heading: "Why see a dentist?", body: "UK law allows only dental professionals to provide tooth whitening. A check-up first makes sure your teeth and gums are healthy and that whitening is right for you." },
      { heading: "How it works", body: "We take impressions or scans to make trays that fit your teeth closely. You wear them with a prescribed gel for a set time, following our instructions." },
      { heading: "What to expect", body: "Some people notice temporary sensitivity, which usually settles. Results vary and fade gradually, and crowns, fillings and bonding won't change colour." },
    ],
  },
  hygiene: {
    label: "Gum health and hygiene",
    keywords: /\b(hygien|gum|periodont|scale|plaque|bleeding|calculus|tartar|interdental)\w*/i,
    reason: "to ask about a hygiene visit",
    hashtags: ["#gumhealth", "#dentalhygiene", "#healthygums"],
    suits: [F.visitOften.text],
    angles: [
      {
        headlines: ["Healthy gums, healthy smile"],
        hooks: [{ text: "Gum disease is common, and often preventable.", section: "What helps" }],
        facts: [F.gumCommon, F.gumBrush, F.gumBetween, F.gumSmoking, F.gumTeach],
      },
      {
        match: /\bbleed\w*/i,
        headlines: ["Why do my gums bleed?"],
        hooks: [{ text: "Bleeding gums are a sign worth acting on.", section: "Signs to look out for" }],
        facts: [F.gumBleed, F.gumCommon, F.gumBetween, F.gumSmoking],
      },
      {
        match: /\b(between|interdental|floss\w*)\b/i,
        headlines: ["Cleaning between your teeth"],
        hooks: [{ text: "Brushing alone misses the spaces between teeth.", section: "What helps" }],
        facts: [F.gumBetween, F.gumTeach, F.gumBrush, F.gumSpit, F.gumSmoking],
      },
      {
        match: /\b(appointment|visit|hygienist|scale|polish)\w*/i,
        headlines: ["Your hygiene appointment, explained"],
        hooks: [{ text: "Gum disease is common, and often preventable.", section: "Your hygiene visit" }],
        facts: [F.visitWhat, F.visitOften, F.gumTeach, F.visitAfter],
      },
    ],
    sections: [
      { heading: "Signs to look out for", body: "Bleeding when brushing, bad breath, receding gums and loose teeth can all be signs of gum disease. Early changes often cause no discomfort, so regular checks matter." },
      { heading: "What helps", body: "Brush twice daily with fluoride toothpaste, clean between your teeth once a day with interdental brushes, and stop smoking if you smoke." },
      { heading: "Your hygiene visit", body: "Your hygienist removes hardened deposits, checks your gums and tailors advice to you. How often you need to come depends on your gum health." },
    ],
  },
  orthodontics: {
    label: "Orthodontics and aligners",
    keywords: /\b(ortho|aligner|brace|invisalign|retainer|crowding|straighten)\w*/i,
    reason: "to ask about straightening your teeth",
    hashtags: ["#orthodontics", "#clearaligners", "#straightteeth"],
    suits: ["The right choice depends on how your teeth sit, your goals and how you live day to day.", F.orthoLength.text],
    angles: [
      {
        headlines: ["Straighter teeth: your options", "Aligners and braces explained"],
        hooks: [{ text: "Thinking about straightening your teeth?", section: "Your options" }, { text: "Clear aligners or fixed braces?", section: "Your options" }],
        facts: [F.orthoLength, F.orthoWear, F.orthoCheck, F.orthoClean, F.orthoTender, F.orthoRetain],
      },
      {
        match: /\bretain\w*/i,
        headlines: ["Why retainers matter"],
        hooks: [{ text: "Treatment doesn't end when the braces come off.", section: "Keeping the result" }],
        facts: [F.orthoRetain, F.orthoLength, F.orthoCheck],
      },
      {
        match: /\badults?\b/i,
        headlines: ["Is orthodontic treatment for adults too?"],
        hooks: [{ text: "Thinking about straightening your teeth?", section: "Your options" }],
        facts: [F.orthoAdults, F.orthoCheck, F.orthoLength, F.orthoTender, F.orthoRetain],
      },
    ],
    sections: [
      { heading: "Your options", body: "Clear aligners and fixed braces can both move teeth. The right choice depends on how your teeth sit, your goals and how you live day to day." },
      { heading: "During treatment", body: "Aligners need to be worn for most of the day and removed for eating and cleaning. Good brushing protects your teeth while they move." },
      { heading: "Keeping the result", body: "Teeth naturally drift back over time, so retainers are an important part of treatment and are usually worn long term." },
    ],
  },
  preventive: {
    label: "Preventive care",
    keywords: /\b(check-?up|prevent|fluoride|sugar|decay|cavit|exam|children|kids|diet)\w*/i,
    reason: "to ask about a check-up",
    hashtags: ["#preventivedentistry", "#oralhealth", "#healthysmile"],
    angles: [
      {
        headlines: ["Small habits, healthy teeth"],
        hooks: [{ text: "Most tooth decay is preventable.", section: "Daily care" }],
        facts: [F.prevBrush, F.prevSpit, F.prevMeals, F.prevOften, F.prevEarly],
      },
      {
        match: /\b(sugar\w*|sweets?|diet|snack\w*|halloween|drinks?)\b/i,
        headlines: ["Sugar and your teeth"],
        hooks: [{ text: "It's how often you have sugar that counts.", section: "Food and drink" }],
        facts: [F.prevOften, F.prevMeals, F.prevWater],
      },
      {
        match: /\bfluorid\w*/i,
        headlines: ["Fluoride: how it protects"],
        hooks: [{ text: "Most tooth decay is preventable.", section: "Daily care" }],
        facts: [F.prevBrush, F.prevSpit],
      },
      {
        match: /\b(check-?ups?|exam\w*)\b/i,
        headlines: ["Why regular check-ups matter"],
        hooks: [{ text: "What happens at a check-up?", section: "Check-ups" }],
        facts: [F.prevExam, F.prevEarly, F.prevRisk],
      },
    ],
    sections: [
      { heading: "Daily care", body: "Brush twice a day for two minutes with fluoride toothpaste, spit but don't rinse, and clean between your teeth. These simple habits prevent most decay." },
      { heading: "Food and drink", body: "Keep sugary foods and drinks to mealtimes and choose water or milk between meals. Frequent sugar is the main cause of tooth decay." },
      { heading: "Check-ups", body: "Regular check-ups let us catch problems early. How often you need one depends on your own risk, and we'll advise you." },
    ],
  },
};

export const CATEGORIES = Object.keys(LIBRARY) as Category[];

/** Best-guess category from any text (photo title, file name). Defaults to preventive care, so never use it to choose what to write. */
export const classifyTopic = (text: string | null | undefined): Category => matchTopic(text) ?? "preventive";

/** The category a text is really about, or null when the library has nothing on it. */
export function matchTopic(text: string | null | undefined): Category | null {
  const t = (text ?? "").toLowerCase();
  let best: Category | null = null;
  let score = 0;
  for (const c of CATEGORIES) {
    const m = t.match(new RegExp(LIBRARY[c].keywords.source, "gi"));
    if (m && m.length > score) {
      best = c;
      score = m.length;
    }
  }
  return best ?? (/\b(teeth|tooth|toothbrush\w*|brushing|floss\w*|oral health|dental health|mouthwash|toothpaste)\b/.test(t) ? "preventive" : null);
}

export type Subject = { everyday: EverydayKind; category: null } | { category: Category; everyday: null };

/** What a request is about: the practice itself, a treatment, or null (nothing the built-in library can write honestly). */
export function subjectOf(topic: string): Subject | null {
  const everyday = everydayKind(topic);
  if (everyday && isStrongEveryday(everyday)) return { everyday, category: null };
  const category = matchTopic(topic);
  if (category) return { category, everyday: null };
  return everyday ? { everyday, category: null } : null;
}

/** Deterministic PRNG so the same seed gives the same draft and different seeds vary. */
function rng(seed: string) {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };
}

function pick<T>(arr: T[], r: () => number): T {
  return arr[Math.floor(r() * arr.length) % arr.length];
}

function shuffled<T>(arr: T[], r: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Requests for the treatment as a whole: the first subject in each category. */
const OVERVIEW = /\b(what to expect|what happens|what(['’]?s| is| are) (it |they )?(involved|like)|what (it|they) involves?|how (it|they) works?|how does|step by step|explained|right for|suit(s|ed|able|ability)?|options?|alternatives?|replac\w*)\b/i;

const FILLER = new Set("a an and are be can dental do for from how i in is it my of on or our teeth that the their they to tooth us we when with you your".split(" "));
const distinctive = (text: string, category: Category) =>
  text.toLowerCase().replace(new RegExp(LIBRARY[category].keywords.source, "gi"), " ").match(/[a-z]+/g)?.filter((w) => w.length > 1 && !FILLER.has(w)) ?? [];

/** The library headline a request is really asking for: every telling word of the headline (two or more) is in the request. The fullest match wins. */
function headlineAsked(topic: string, category: Category): { angle: Angle; headline: string } | null {
  const said = new Set(distinctive(topic, category));
  let best: { angle: Angle; headline: string; score: number } | null = null;
  for (const angle of LIBRARY[category].angles)
    for (const headline of angle.headlines) {
      const w = distinctive(headline, category);
      if (w.length > 1 && w.every((x) => said.has(x)) && w.length > (best?.score ?? 0)) best = { angle, headline, score: w.length };
    }
  return best;
}

export interface LibraryRequest {
  format: ContentFormat;
  category: Category;
  practiceName: string;
  seed: string;
  audience?: "patients" | "referring_dentists";
  /** What was asked for, so a request about aftercare gets aftercare. */
  topic?: string;
  /** The practice's saved public number. Without one, the draft shows where it's missing. */
  phone?: string | null;
  callToAction?: string;
}

export function libraryDraft(p: LibraryRequest): ContentBody {
  const c = LIBRARY[p.category];
  const r = rng(`${p.category}|${p.format}|${p.seed}`);
  const spec = FORMATS[p.format];
  const long = isDocumentFormat(p.format);
  // A named subject first, then a headline that says the same thing, then the treatment as a whole. Only then at random.
  const topic = p.topic ?? "";
  const headline = headlineAsked(topic, p.category);
  const asked = c.angles.find((a) => a.match?.test(topic)) ?? headline?.angle ?? (OVERVIEW.test(topic) ? c.angles[0] : undefined);
  const angle = asked ?? pick(c.angles.filter((a) => !(long && a.short)), r);
  const drawn = pick(angle.headlines, r);
  const title = headline?.angle === angle ? headline.headline : drawn;
  const { text: hook, section: answer } = pick(angle.hooks, r);
  const ctaText = p.callToAction ?? contactLine({ format: p.format, phone: p.phone, reason: (p.format === "tv_video" && angle.screenReason) || c.reason });

  // The lead fact first, a risk or limit always kept, and the rest at random.
  const [lead, ...others] = angle.facts;
  const limit = lead.limit ? lead : pick(angle.facts.filter((f) => f.limit), r);
  const rest = shuffled(others.filter((f) => f !== limit), r);
  const choose = (n: number): Fact[] => (!limit || limit === lead ? [lead, ...rest].slice(0, n) : [lead, ...rest.slice(0, Math.max(0, n - 2)), limit]);

  const target = spec.frames ? Math.min(spec.frames.max, Math.max(spec.frames.min, p.format === "tv_video" ? 4 : 5)) : 0;
  const slides = target > 1 ? choose(target - 2) : [];
  const timed = (f: { heading: string; body: string }, seconds: number) => ({ ...f, seconds: p.format === "tv_video" ? screenSeconds(f) : seconds });
  const frames =
    target > 1
      ? [timed({ heading: title, body: hook }, 5), ...slides.map((f) => timed({ heading: f.heading, body: f.text }, 6)), timed({ heading: "Next step", body: ctaText }, 5)]
      : target === 1
        ? [{ heading: title, body: hook, seconds: 5 }]
        : [];
  const said = choose(3).filter((f) => !c.suits?.includes(f.text));
  const caption = balancedCaption(spec.captionLimit, {
    opening: hook,
    // The chosen limit first, then any shorter one, for captions with little room.
    limits: limit ? [limit, ...angle.facts.filter((f) => f.limit && f !== limit)].map((f) => f.text) : [],
    suits: c.suits ?? [],
    extra: said.filter((f) => !f.limit).map((f) => f.text),
    closing: ctaText,
  });
  const sections = long
    ? c.sections.filter((s) => p.format === "leaflet" || !s.leafletOnly)
    : c.sections.filter((s) => s.heading === answer);
  return {
    title,
    hook,
    caption,
    hashtags: [...c.hashtags, "#dentist", "#ukdentist"].slice(0, 6),
    altText: `Graphic from ${p.practiceName} titled "${title}" about ${c.label.toLowerCase()}.`,
    frames,
    sections: [...sections.map((s) => ({ heading: s.heading, body: s.body })), { heading: "Next step", body: ctaText }],
    callToAction: ctaText,
  };
}

/**
 * A caption that keeps one limit and one line on who it suits. If both don't fit with the opening line, shorter
 * ones are tried, and then the opening line goes (it is on the picture already).
 */
function balancedCaption(max: number, p: { opening: string; limits: string[]; suits: string[]; extra: string[]; closing: string }): string {
  const pairs = (p.limits.length ? p.limits : [""]).flatMap((l) => (p.suits.length ? p.suits : [""]).map((s) => [l, s].filter(Boolean)));
  for (const opening of [p.opening, ""])
    for (const must of pairs) {
      const caption = captionWithin(max, { opening, must, extra: p.extra, closing: p.closing });
      if (must.every((m) => caption.includes(m)) && caption.endsWith(p.closing)) return caption;
    }
  return captionWithin(max, { opening: p.opening, must: pairs[0], extra: p.extra, closing: p.closing });
}

/** Every new implant leaflet carries the treatment page's risks, whoever or whatever wrote the rest of it. */
export function withImplantRisks(b: ContentBody): ContentBody {
  if (b.sections.some((s) => s.body.includes(IMPLANT_RISKS))) return b;
  const at = b.sections.findIndex((s) => /^(looking after|next step)/i.test(s.heading));
  const i = at < 0 ? b.sections.length : at;
  return { ...b, sections: [...b.sections.slice(0, i), { heading: "Risks and limitations", body: IMPLANT_RISKS }, ...b.sections.slice(i)] };
}

export const ABOUT_THE_REQUEST =
  "Write about exactly what TOPIC asks, and nothing else. If it is about the team, the building, opening hours or an event, keep it about that: no treatments, no dental advice. Leave out any name, date or fact you were not given; never make one up.";

/** Prompt for the live LLM when no seminar passages match (Tier 2, general UK guidance). */
export function generalPrompt(p: { format: ContentFormat; topic: string; practiceName: string; callToAction?: string }): { system: string; user: string } {
  const spec = FORMATS[p.format];
  return {
    system: [
      `You write ${spec.label} content for ${p.practiceName}, a UK dental practice.`,
      ABOUT_THE_REQUEST,
      "Base every statement on mainstream UK guidance (NHS, Delivering Better Oral Health, British Society of Periodontology). Be conservative; never invent statistics or claim outcomes.",
      "UK rules: no superlatives, no guarantees, no 'painless', no prescription-only medicine names, no 'specialist' titles, no pressure selling. British English, warm and plain, reading age 12.",
      PATIENT_APPEAL,
      `Reply with JSON only: {"title":str,"hook":str,"caption":str,"hashtags":[str],"altText":str,"frames":[{"heading":str,"body":str,"seconds":num}],"sections":[{"heading":str,"body":str}],"callToAction":str}.`,
      spec.frames ? `frames: ${spec.frames.min}-${spec.frames.max} items, each body under 160 characters.` : "frames: [].",
    ].join("\n"),
    user: [`TOPIC: ${p.topic}`, p.callToAction ? `CALL TO ACTION (use word for word): ${p.callToAction}` : ""].filter(Boolean).join("\n\n"),
  };
}
