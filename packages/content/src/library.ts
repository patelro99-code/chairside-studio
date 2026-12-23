import { PATIENT_APPEAL } from "./draft";
import { everydayKind, isStrongEveryday, type EverydayKind } from "./everyday";
import { FORMATS, isDocumentFormat, type ContentBody, type ContentFormat } from "./formats";

/**
 * Tier 2 evidence library: patient-friendly copy written to mainstream UK
 * guidance (NHS / Delivering Better Oral Health, BSP, GDC/ASA advertising
 * rules). Used whenever the private seminar knowledge base has nothing on a
 * topic and no live LLM is configured, so practices never see an error state.
 * Every line is written to pass the UK compliance rules (tested).
 */

export type Category = "implants" | "bonding" | "whitening" | "hygiene" | "orthodontics" | "preventive";

interface CategoryCopy {
  label: string;
  keywords: RegExp;
  headlines: string[];
  hooks: string[];
  facts: string[];
  ctas: string[];
  hashtags: string[];
  sections: Array<{ heading: string; body: string }>;
}

export const LIBRARY: Record<Category, CategoryCopy> = {
  implants: {
    label: "Dental implants",
    keywords: /\b(implant|osseo|abutment|missing tooth|missing teeth|denture|crown on implant)\w*/i,
    headlines: ["Life with a dental implant", "Replacing a missing tooth, step by step", "Caring for your new implant", "Is an implant right for you?"],
    hooks: ["What actually happens during implant treatment?", "A missing tooth affects more than your smile.", "Implants need daily care too."],
    facts: [
      "A dental implant is a small titanium post that replaces the root of a missing tooth.",
      "Healing usually takes around three to six months while the bone bonds to the implant.",
      "A thorough assessment, often including a 3D scan, helps us plan treatment safely.",
      "Smoking and uncontrolled diabetes can affect how well implants heal.",
      "Implants need the same daily brushing and cleaning between teeth as natural teeth.",
      "Regular reviews let us check the gum and bone around your implant.",
      "Bridges and dentures are alternatives, and we'll talk through each option with you.",
    ],
    ctas: ["Ask us whether implants are suitable for you.", "Book an implant consultation to discuss your options.", "Talk to us at your next check-up."],
    hashtags: ["#dentalimplants", "#missingtooth", "#implantcare"],
    sections: [
      { heading: "What is an implant?", body: "An implant is a small titanium post placed in the jawbone to replace the root of a missing tooth. Once it has healed, a crown, bridge or denture is attached to it." },
      { heading: "How long does it take?", body: "Most treatment takes three to six months from placement to the final tooth, because the bone needs time to bond to the implant. Some cases need bone grafting first, which adds time." },
      { heading: "Is it right for me?", body: "We check your general health, gums and bone with an examination and usually a scan. Smoking, gum disease and some medical conditions can affect the result, and we'll discuss alternatives such as bridges or dentures." },
      { heading: "Looking after it", body: "Brush twice daily, clean between teeth with interdental brushes and keep your regular reviews. Healthy gums help your implant last." },
    ],
  },
  bonding: {
    label: "Composite bonding",
    keywords: /\b(bonding|composite|edge bonding|chipped|chip|veneer)\w*/i,
    headlines: ["Composite bonding explained", "Small changes, carefully planned", "Repairing chipped teeth", "Bonding: what to expect"],
    hooks: ["Chipped or uneven edges? There may be a conservative option.", "How is composite bonding done?", "Bonding is planned around your natural teeth."],
    facts: [
      "Composite bonding uses tooth-coloured material to reshape or repair teeth.",
      "It usually needs little or no drilling of healthy tooth.",
      "Treatment can often be completed in one or two visits.",
      "Bonding can stain and chip over time, so it may need polishing or repair.",
      "Any whitening is usually done first, because bonding won't change colour.",
      "A healthy mouth is checked before cosmetic treatment begins.",
    ],
    ctas: ["Ask us about composite bonding at your next visit.", "Book a consultation to talk through your smile goals.", "Find out whether bonding suits you."],
    hashtags: ["#compositebonding", "#smiledesign", "#cosmeticdentistry"],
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
    headlines: ["Professional whitening, explained", "Brighter teeth, safely", "Why whitening starts with a check-up", "Whitening: your questions answered"],
    hooks: ["In the UK, whitening is a dental treatment.", "Thinking about whitening?", "Why does whitening need a dentist?"],
    facts: [
      "In the UK, tooth whitening can only legally be provided by a dental professional.",
      "We examine your teeth and gums first to make sure whitening is suitable.",
      "Custom-fitted trays help keep the gel on your teeth and off your gums.",
      "Some people notice temporary sensitivity, which usually settles.",
      "Whitening won't change the colour of crowns, fillings or bonding.",
      "Results vary from person to person and fade gradually over time.",
    ],
    ctas: ["Ask us whether whitening is suitable for you.", "Book a whitening consultation.", "Talk to us about your options at your next visit."],
    hashtags: ["#teethwhitening", "#brightersmile", "#safewhitening"],
    sections: [
      { heading: "Why see a dentist?", body: "UK law allows only dental professionals to provide tooth whitening. A check-up first makes sure your teeth and gums are healthy and that whitening is right for you." },
      { heading: "How it works", body: "We take impressions or scans to make trays that fit your teeth closely. You wear them with a prescribed gel for a set time, following our instructions." },
      { heading: "What to expect", body: "Some people notice temporary sensitivity, which usually settles. Results vary and fade gradually, and crowns, fillings and bonding won't change colour." },
    ],
  },
  hygiene: {
    label: "Gum health and hygiene",
    keywords: /\b(hygien|gum|periodont|scale|plaque|bleeding|calculus|tartar|interdental)\w*/i,
    headlines: ["Healthy gums, healthy smile", "Why do my gums bleed?", "Your hygiene appointment, explained", "Cleaning between your teeth"],
    hooks: ["Bleeding gums are a sign worth acting on.", "Gum disease is common, and often preventable.", "Brushing alone misses the spaces between teeth."],
    facts: [
      "Bleeding when you brush can be an early sign of gum inflammation.",
      "Gum disease is very common and can often be managed with good home care and professional cleaning.",
      "Interdental brushes clean between teeth where a toothbrush can't reach.",
      "Smoking increases the risk of gum disease and can hide early signs such as bleeding.",
      "Brush twice a day for two minutes with a fluoride toothpaste.",
      "Spit, don't rinse, after brushing so the fluoride keeps working.",
      "Your hygienist can show you techniques that suit your mouth.",
    ],
    ctas: ["Book a hygiene appointment.", "Ask your hygienist about interdental cleaning.", "Mention any bleeding gums at your next visit."],
    hashtags: ["#gumhealth", "#dentalhygiene", "#healthygums"],
    sections: [
      { heading: "Signs to look out for", body: "Bleeding when brushing, bad breath, receding gums and loose teeth can all be signs of gum disease. Early changes often cause no discomfort, so regular checks matter." },
      { heading: "What helps", body: "Brush twice daily with fluoride toothpaste, clean between your teeth once a day with interdental brushes, and stop smoking if you smoke." },
      { heading: "Your hygiene visit", body: "Your hygienist removes hardened deposits, checks your gums and tailors advice to you. How often you need to come depends on your gum health." },
    ],
  },
  orthodontics: {
    label: "Orthodontics and aligners",
    keywords: /\b(ortho|aligner|brace|invisalign|retainer|crowding|straighten)\w*/i,
    headlines: ["Straighter teeth: your options", "Aligners and braces explained", "Why retainers matter", "Is orthodontic treatment for adults too?"],
    hooks: ["Thinking about straightening your teeth?", "Clear aligners or fixed braces?", "Treatment doesn't end when the braces come off."],
    facts: [
      "Orthodontic treatment can be suitable for adults as well as children.",
      "Clear aligners are designed to be worn for around 22 hours a day.",
      "A full assessment, including your gum health, comes before any treatment.",
      "Teeth naturally tend to move back, so retainers are worn long term.",
      "Keeping teeth and aligners clean during treatment protects your enamel.",
      "We'll explain the expected length of treatment and the options available.",
    ],
    ctas: ["Ask us about straightening options.", "Book an orthodontic assessment.", "Talk to us about aligners at your next visit."],
    hashtags: ["#orthodontics", "#clearaligners", "#straightteeth"],
    sections: [
      { heading: "Your options", body: "Clear aligners and fixed braces can both move teeth. The right choice depends on how your teeth sit, your goals and how you live day to day." },
      { heading: "During treatment", body: "Aligners need to be worn for most of the day and removed for eating and cleaning. Good brushing protects your teeth while they move." },
      { heading: "Keeping the result", body: "Teeth naturally drift back over time, so retainers are an important part of treatment and are usually worn long term." },
    ],
  },
  preventive: {
    label: "Preventive care",
    keywords: /\b(check-?up|prevent|fluoride|sugar|decay|cavit|exam|children|kids|diet)\w*/i,
    headlines: ["Small habits, healthy teeth", "Why regular check-ups matter", "Sugar and your teeth", "Fluoride: how it protects"],
    hooks: ["Most tooth decay is preventable.", "It's how often you have sugar that counts.", "What happens at a check-up?"],
    facts: [
      "Brush twice a day with a fluoride toothpaste, last thing at night and one other time.",
      "Spit out after brushing but don't rinse, so the fluoride keeps protecting your teeth.",
      "How often you have sugary food and drinks matters more than how much.",
      "Keeping sugary snacks to mealtimes gives teeth time to recover.",
      "Regular check-ups help spot problems early, when they're simpler to treat.",
      "Your dentist will recommend how often you need a check-up based on your risk.",
    ],
    ctas: ["Book your next check-up.", "Ask us for personalised prevention advice.", "Bring the whole family for a check-up."],
    hashtags: ["#preventivedentistry", "#oralhealth", "#healthysmile"],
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

export function libraryDraft(p: { format: ContentFormat; category: Category; practiceName: string; seed: string; audience?: "patients" | "referring_dentists"; callToAction?: string }): ContentBody {
  const c = LIBRARY[p.category];
  const r = rng(`${p.category}|${p.format}|${p.seed}`);
  const spec = FORMATS[p.format];
  const title = pick(c.headlines, r);
  const hook = pick(c.hooks, r);
  const facts = shuffled(c.facts, r);
  const ctaText = p.callToAction ?? pick(c.ctas, r);
  const frameCount = spec.frames ? Math.min(spec.frames.max, Math.max(spec.frames.min, p.format === "tv_video" ? 4 : 5)) : 0;
  const frames =
    frameCount > 0
      ? Array.from({ length: frameCount }, (_, i) => {
          if (i === 0) return { heading: title, body: hook, seconds: 5 };
          if (i === frameCount - 1) return { heading: "Next step", body: ctaText, seconds: 5 };
          return { heading: ["Good to know", "The facts", "Did you know?", "Top tip"][i % 4], body: facts[i - 1], seconds: 6 };
        })
      : [];
  const caption = spec.captionLimit ? `${hook}\n\n${facts.slice(0, 3).join(" ")}\n\n${ctaText}`.slice(0, spec.captionLimit) : "";
  return {
    title,
    hook,
    caption,
    hashtags: [...c.hashtags, "#dentist", "#ukdentist"].slice(0, 6),
    altText: `Graphic from ${p.practiceName} titled "${title}" about ${c.label.toLowerCase()}.`,
    frames,
    sections: shuffled(c.sections, r).slice(0, isDocumentFormat(p.format) ? 4 : 2).concat([{ heading: "Next step", body: ctaText }]),
    callToAction: ctaText,
  };
}

export const ABOUT_THE_REQUEST =
  "Write about exactly what TOPIC asks, and nothing else. If it is about the team, the building, opening hours or an event, keep it about that: no treatments, no dental advice. Leave out any name, date or fact you were not given; never make one up.";

/** Prompt for the live LLM when no seminar passages match (Tier 2, general UK guidance). */
export function generalPrompt(p: { format: ContentFormat; topic: string; practiceName: string }): { system: string; user: string } {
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
    user: `TOPIC: ${p.topic}`,
  };
}
