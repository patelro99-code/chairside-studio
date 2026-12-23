/**
 * Phase 1 of the revenue OS: treatment landing pages, enquiries and the weekly check-in.
 * Everything a patient sees here is fixed, approved text. Nothing is generated per visitor.
 * The lists below mirror check constraints in supabase/migrations/20261214002700_enquiries.sql.
 */
import { compliantText, type Region } from "./compliance";
import type { CaseType } from "./classify";

export const TREATMENTS = {
  implants: "Dental implants",
  clear_aligners: "Clear aligners",
  bonding: "Composite bonding",
  veneers: "Veneers",
  whitening: "Teeth whitening",
  hygiene: "Hygiene and gum health",
  general: "General dentistry",
} as const;
export type Treatment = keyof typeof TREATMENTS;
export const TREATMENT_KEYS = Object.keys(TREATMENTS) as Treatment[];

export const HOOK_ANGLES = {
  education: "Education",
  myth_buster: "Myth-buster",
  nervous_patient: "Nervous patients",
  cost_finance: "Cost and finance",
  suitability: "Suitability and alternatives",
  maintenance: "Maintenance",
  case_spotlight: "Case spotlight",
  seasonal: "Seasonal",
} as const;
export type HookAngle = keyof typeof HOOK_ANGLES;

export const SPEAKER_ROLES = { dentist: "Dentist", dental_nurse: "Dental nurse", hygienist: "Hygienist", dental_therapist: "Dental therapist", practice: "The practice" } as const;
export type SpeakerRole = keyof typeof SPEAKER_ROLES;

export const CONTACT_WINDOWS = { morning: "Mornings", afternoon: "Afternoons", evening: "Early evenings", any: "Any time" } as const;
export type ContactWindow = keyof typeof CONTACT_WINDOWS;

export function treatmentForCase(caseType: CaseType): Treatment {
  switch (caseType) {
    case "bonding":
      return "bonding";
    case "full_arch":
      return "implants";
    case "invisalign":
      return "clear_aligners";
    case "hygiene":
      return "hygiene";
    default:
      return "general";
  }
}

// ---------------------------------------------------------------- enquiry stages

export const ENQUIRY_STAGES = ["new", "contacted", "consult_booked", "consult_attended", "treatment_accepted", "treatment_started"] as const;
export type OpenStage = (typeof ENQUIRY_STAGES)[number];
export type EnquiryStage = OpenStage | "no_show" | "not_proceeding" | "erased";

export const STAGE_LABELS: Record<EnquiryStage, string> = {
  new: "New",
  contacted: "Contacted",
  consult_booked: "Consultation booked",
  consult_attended: "Consultation attended",
  treatment_accepted: "Treatment accepted",
  treatment_started: "Treatment started",
  no_show: "Missed consultation",
  not_proceeding: "Not proceeding",
  erased: "Erased",
};

/**
 * The rule the database enforces (private.enquiry_move_ok). Forward jumps are allowed because the
 * weekly check-in skips stages; nothing goes backward except a missed consultation being rebooked.
 */
export function canMoveEnquiry(from: EnquiryStage, to: EnquiryStage): boolean {
  if (from === to || from === "erased") return false;
  if (to === "erased") return true;
  if (from === "treatment_started" || from === "not_proceeding") return false;
  if (to === "not_proceeding") return true;
  if (to === "no_show") return from === "new" || from === "contacted" || from === "consult_booked";
  if (from === "no_show") return to === "consult_booked" || to === "consult_attended" || to === "treatment_accepted" || to === "treatment_started";
  return ENQUIRY_STAGES.indexOf(to as OpenStage) > ENQUIRY_STAGES.indexOf(from as OpenStage);
}

/** The three buttons of the weekly check-in, and the stage each one records. */
export const CHECKIN_ACTIONS = [
  { key: "booked", label: "Booked", stage: "consult_booked" },
  { key: "started", label: "Started treatment", stage: "treatment_started" },
  { key: "not_proceeding", label: "Not proceeding", stage: "not_proceeding" },
] as const satisfies ReadonlyArray<{ key: string; label: string; stage: EnquiryStage }>;

export const RETENTION_DAYS = { closed: 60, open: 180 } as const;

// ---------------------------------------------------------------- landing pages

export interface LandingContent {
  headline: string;
  intro: string;
  sections: Array<{ heading: string; body: string }>;
  faqs: Array<{ q: string; a: string }>;
  cta: string;
}

interface Topic {
  intro: string;
  involves: string;
  risks: string;
  alternatives: string;
  faqs: Array<{ q: string; a: string }>;
  cosmetic: boolean;
}

/** Also printed on every new implant leaflet, so the page and the leaflet always say the same. */
export const IMPLANT_RISKS =
  "As with any surgery there can be swelling, bruising and discomfort afterwards, and a small risk of infection, nerve injury or the implant not fusing with the bone. Smoking, diabetes and gum disease raise the risk of problems. Implants need daily cleaning and regular check-ups to last.";

const TOPICS: Record<Treatment, Topic> = {
  implants: {
    intro: "A dental implant is a titanium or ceramic post placed in the jaw to support a crown, bridge or denture where teeth are missing.",
    involves:
      "It starts with a consultation, an examination and usually a 3D scan to check the bone and gums. The implant is placed under local anaesthetic, then left to heal, usually for a few months, before the final teeth are fitted. Some people need bone grafting first.",
    risks: IMPLANT_RISKS,
    alternatives: "Alternatives include a bridge, a removable denture, or leaving the space. Your dentist will explain the pros and cons of each for you.",
    faqs: [
      { q: "Am I suitable for implants?", a: "That can only be decided after an examination and scan at a consultation. Bone levels, gum health and general health all play a part." },
      { q: "How long does treatment take?", a: "Usually several months from placement to the final teeth, longer if bone grafting is needed. You will get a written plan with timings." },
      { q: "What does it cost?", a: "Fees depend on how many implants you need and whether extra procedures are required. You will receive a written estimate after your consultation, before you decide anything." },
    ],
    cosmetic: false,
  },
  clear_aligners: {
    intro: "Clear aligners are a series of removable, near-invisible trays that move teeth gradually into a planned position.",
    involves:
      "After an examination and a digital scan, your dentist plans the movement and you wear each set of aligners for about 22 hours a day, changing them as directed. Treatment is followed by retainers to hold the result.",
    risks:
      "Teeth can feel tender when you change aligners, speech may be affected for a few days, and results depend on wearing the aligners as directed. Without retainers teeth can move back. Some cases need attachments, extra aligners or a different approach.",
    alternatives: "Fixed braces, limited orthodontics, or cosmetic options such as bonding may suit some people. Some people choose no treatment.",
    faqs: [
      { q: "Can aligners treat my teeth?", a: "Many cases can be treated, but not all. Your dentist will tell you at a consultation whether aligners or another option is better for you." },
      { q: "How long will I wear them?", a: "It varies with the amount of movement needed, from a few months to over a year. Your plan will give an estimate." },
      { q: "Do I need retainers afterwards?", a: "Yes. Retainers are needed to keep teeth in their new position, usually long term." },
    ],
    cosmetic: true,
  },
  bonding: {
    intro: "Composite bonding uses tooth-coloured resin to reshape or repair teeth, for example to close small gaps or cover chips.",
    involves:
      "The tooth surface is prepared, usually with little or no drilling, and resin is added, shaped and polished in the same visit. Some people have teeth straightened or whitened first.",
    risks:
      "Bonding can chip, stain or wear over time and may need polishing, repair or replacement after some years. It is not suitable for everyone, for example where the bite puts heavy force on the front teeth.",
    alternatives: "Alternatives include orthodontics, whitening, veneers, crowns, or leaving the teeth as they are.",
    faqs: [
      { q: "How long does bonding last?", a: "It varies with your bite, habits and care. Many people need a repair or replacement after some years. Your dentist will discuss what to expect for you." },
      { q: "Does it damage my teeth?", a: "Bonding usually needs little or no removal of tooth, but your dentist will explain exactly what is involved in your case." },
      { q: "What does it cost?", a: "Fees depend on the number of teeth and the work needed. You will receive a written estimate after your consultation." },
    ],
    cosmetic: true,
  },
  veneers: {
    intro: "Veneers are thin shells of porcelain or composite bonded to the front of teeth to change their shape or colour.",
    involves:
      "After a consultation and planning, which may include a trial smile, teeth are usually prepared by removing a thin layer of enamel. Porcelain veneers are made in a laboratory and fitted at a later visit.",
    risks:
      "Removing enamel cannot be reversed. Veneers can chip, debond or need replacing over time, and teeth may be sensitive afterwards. They are not suitable for everyone, for example with gum disease or heavy grinding.",
    alternatives: "Alternatives include whitening, bonding, orthodontics, crowns, or no treatment.",
    faqs: [
      { q: "Are veneers permanent?", a: "The preparation of the tooth is permanent, so you will always need a covering. Veneers themselves may need replacing after some years." },
      { q: "Am I suitable?", a: "That depends on your gums, bite and the condition of your teeth. It is decided at a consultation after an examination." },
      { q: "What does it cost?", a: "Fees depend on the number of teeth and the material. You will receive a written estimate after your consultation." },
    ],
    cosmetic: true,
  },
  whitening: {
    intro: "Professional whitening lightens the natural colour of teeth using whitening gel and custom-made trays, supervised by a dentist.",
    involves:
      "After an examination to check teeth and gums are healthy, impressions or scans are taken for trays. You wear the trays with gel at home as directed, with a review afterwards.",
    risks:
      "Teeth and gums can be temporarily sensitive. Results vary between people, fade over time, and whitening does not change the colour of crowns, veneers or fillings.",
    alternatives: "Alternatives include a scale and polish to remove surface stains, bonding or veneers, or no treatment.",
    faqs: [
      { q: "Is whitening safe?", a: "When prescribed and supervised by a dentist after an examination, whitening is considered safe. It is illegal for anyone other than a dental professional to provide it in the UK." },
      { q: "How long do results last?", a: "It varies with diet and habits. Top-ups are sometimes needed." },
      { q: "Will it whiten my fillings or crowns?", a: "No. Your dentist will explain how this affects your result." },
    ],
    cosmetic: true,
  },
  hygiene: {
    intro: "A hygiene appointment helps keep gums healthy and removes the hard deposits that brushing at home cannot.",
    involves:
      "Your hygienist or therapist checks your gums, cleans and polishes your teeth, and gives advice on cleaning at home, including around implants, veneers, bonding or aligners.",
    risks: "Teeth can feel sensitive for a day or two afterwards, and gums may bleed a little if they are inflamed.",
    alternatives: "Cleaning at home cannot remove hardened deposits, but good daily brushing and cleaning between teeth reduce how often you need professional cleaning.",
    faqs: [
      { q: "How often should I see the hygienist?", a: "It depends on your gum health. Your dentist or hygienist will recommend an interval for you." },
      { q: "Can I book without seeing the dentist first?", a: "Some practices offer direct access to the hygienist. Ask reception how it works here." },
      { q: "Will it hurt?", a: "Most people find it comfortable. Let your hygienist know if you have sensitive teeth so they can help you stay comfortable." },
    ],
    cosmetic: false,
  },
  general: {
    intro: "A check-up and consultation is the starting point for any treatment, and a chance to ask questions about your options.",
    involves: "Your dentist examines your teeth, gums and mouth, may take X-rays, and explains any findings and options before anything is decided.",
    risks: "Every treatment has benefits, risks and alternatives. Your dentist will explain them for your situation so you can decide.",
    alternatives: "You can always choose a second opinion, a different option, or no treatment.",
    faqs: [
      { q: "Do I need to be a patient already?", a: "No. Use the form and reception will explain how to book." },
      { q: "What should I bring?", a: "A list of any medicines you take and any questions you have. Do not send medical details through this form." },
    ],
    cosmetic: false,
  },
};

export interface LandingDraftInput {
  treatment: Treatment;
  practiceName: string;
  nhsStatus: "nhs" | "mixed" | "private" | null;
}

/** A balanced, fixed draft for a clinician to edit and approve. Contains every required beat. */
export function landingPageDraft(p: LandingDraftInput): LandingContent {
  const t = TOPICS[p.treatment];
  const label = TREATMENTS[p.treatment];
  const nhs =
    p.nhsStatus === "private"
      ? `${label} at ${p.practiceName} is a private treatment.`
      : t.cosmetic
        ? `${label} for cosmetic reasons is a private treatment and is not available on the NHS.`
        : `Ask us whether NHS or private treatment applies to you. ${p.practiceName} will explain the options and fees before you decide.`;
  return {
    headline: `${label} at ${p.practiceName}`,
    intro: t.intro,
    sections: [
      { heading: "What's involved", body: t.involves },
      { heading: "Risks and limitations", body: t.risks },
      { heading: "Alternatives", body: t.alternatives },
      { heading: "Is it right for you?", body: `Results vary from person to person. Whether this treatment is suitable for you can only be decided at a consultation, after an examination. ${nhs}` },
    ],
    faqs: t.faqs,
    cta: "Ask about a consultation",
  };
}

export function landingText(c: LandingContent): string {
  return [c.headline, c.intro, ...c.sections.flatMap((s) => [s.heading, s.body]), ...c.faqs.flatMap((f) => [f.q, f.a]), c.cta].join("\n");
}

/** "Switch wording" for a treatment page: flagged sentences become their compliant versions. */
export function compliantLanding(c: LandingContent, region: Region): LandingContent {
  const fix = (s: string, max: number) => compliantText(s, region).slice(0, max);
  return {
    headline: fix(c.headline, 120) || c.headline,
    intro: fix(c.intro, 1200),
    sections: c.sections.map((s) => ({ heading: fix(s.heading, 120), body: fix(s.body, 2000) })),
    faqs: c.faqs.map((f) => ({ q: fix(f.q, 200), a: fix(f.a, 1200) })),
    cta: fix(c.cta, 160),
  };
}

/** The four beats every treatment page must keep (checked again before approval). */
export function missingBeats(c: LandingContent): string[] {
  const text = landingText(c).toLowerCase();
  const beats: Array<[string, RegExp]> = [
    ["what's involved", /(involved|involves|procedure|treatment starts|it starts)/],
    ["risks", /(risk|sensitiv|side effect|complication|limitation)/],
    ["alternatives", /alternative/],
    ["results vary and suitability is decided at a consultation", /results vary[\s\S]*consultation|consultation[\s\S]*results vary/],
  ];
  return beats.filter(([, re]) => !re.test(text)).map(([name]) => name);
}

/** Fixed emergency text. Never generated, never personalised. */
export function emergencyBanner(practiceName: string, phone: string | null): string {
  const call = phone ? `call ${practiceName} on ${phone}` : `call ${practiceName}`;
  return `In pain, or have swelling, bleeding or an injury? Don't use this form: ${call}. Out of hours, call NHS 111. If you have difficulty breathing or swallowing, call 999.`;
}

export const FORM_NOTICE = "Please don't include medical details. Reception will reply using the details you give.";

/** Sanitise a clinician's edits: plain text only, bounded sizes. */
export function cleanLandingContent(raw: unknown): LandingContent | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[<>]/g, "").trim().slice(0, max) : "");
  const sections = Array.isArray(r.sections) ? r.sections.slice(0, 8).map((s) => ({ heading: str((s as Record<string, unknown>)?.heading, 120), body: str((s as Record<string, unknown>)?.body, 2000) })) : [];
  const faqs = Array.isArray(r.faqs) ? r.faqs.slice(0, 10).map((f) => ({ q: str((f as Record<string, unknown>)?.q, 200), a: str((f as Record<string, unknown>)?.a, 1200) })) : [];
  const c: LandingContent = {
    headline: str(r.headline, 120),
    intro: str(r.intro, 1200),
    sections: sections.filter((s) => s.heading && s.body),
    faqs: faqs.filter((f) => f.q && f.a),
    cta: str(r.cta, 60) || "Ask about a consultation",
  };
  return c.headline && c.intro ? c : null;
}

// ---------------------------------------------------------------- growth strip

export interface WeekRow {
  week_start: string;
  scans: number;
  clicks: number;
  enquiries: number;
  booked: number;
  started: number;
  not_proceeding: number;
  unlogged: number;
  pipeline_pence: number | null;
}

export interface GrowthStrip {
  observed: { scans: number; clicks: number; enquiries: number };
  reported: { booked: number; started: number; notProceeding: number; pipelinePence: number | null } | null;
  unlogged: number;
  note: string;
}

/**
 * Observed counts (measured) kept apart from the self-reported pipeline. With unlogged enquiries,
 * the reported half says so rather than showing zero.
 */
export function growthStrip(rows: WeekRow[], weeks = 4): GrowthStrip {
  const recent = [...rows].sort((a, b) => b.week_start.localeCompare(a.week_start)).slice(0, weeks);
  const sum = (k: keyof WeekRow) => recent.reduce((t, r) => t + (Number(r[k]) || 0), 0);
  const observed = { scans: sum("scans"), clicks: sum("clicks"), enquiries: sum("enquiries") };
  const unlogged = sum("unlogged");
  const logged = sum("booked") + sum("started") + sum("not_proceeding");
  const values = recent.map((r) => r.pipeline_pence).filter((v): v is number => v !== null);
  const reported = observed.enquiries === 0 || (logged === 0 && unlogged > 0)
    ? null
    : { booked: sum("booked"), started: sum("started"), notProceeding: sum("not_proceeding"), pipelinePence: values.length ? values.reduce((a, b) => a + b, 0) : null };
  const note = observed.enquiries === 0
    ? "No enquiries yet. Each campaign's QR codes and links lead to its treatment page."
    : unlogged > 0
      ? `${unlogged} enquir${unlogged === 1 ? "y is" : "ies are"} unlogged. Update them in this week's check-in.`
      : "Up to date.";
  return { observed, reported, unlogged, note };
}
