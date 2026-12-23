/**
 * Region compliance modules. Each module is a list of deterministic rules run
 * over generated copy plus a required-disclosure builder. UK (GDC Standards +
 * GDC guidance on advertising, ASA/CAP Code incl. the prescription-only
 * medicine ban, HCPC-style title protection) is live. PT, BR, AU and NY ship
 * behind region flags as starter rule sets for local-counsel review.
 *
 * Every finding carries a rating, the rule's source and the date we last read it:
 *   green  = approve as normal
 *   amber  = edit, switch wording, or the practice owner signs and takes responsibility
 *   red    = edit or switch; if signed it can be downloaded, but Arc never posts it
 * Three things are never signable (`protected`): consent for patient images, AI or altered images
 * shown as real results, and invented reviews.
 *
 * These checks are guard rails, not legal advice.
 */

import { PHONE_MISSING } from "./contact";

/** "global" has no regional rule pack: only the patient protections apply. */
export type Region = "global" | "uk" | "eu" | "br" | "us" | "au";
export type Severity = "block" | "warn";
export type Rating = "green" | "amber" | "red";
/** Why a named owner or clinician has to approve. Empty = anyone on the team, or autopilot, may. */
export type SignoffReason = "patient_case" | "clinical_claim" | "offer" | "edited_outside";

export interface ComplianceContext {
  region: Region;
  practiceName: string;
  nhsStatus: "nhs" | "mixed" | "private" | null;
  /** Arc library or AI images are used (illustrations, not patients or results). */
  illustrativeImages?: boolean;
  /** Registrants named in the asset; UK needs GDC numbers. */
  clinicians: Array<{ name: string; registration: string | null; specialistList?: string | null }>;
  usesPatientImage: boolean;
  isBeforeAfter: boolean;
  /** Vault/identifiable image present (needs recorded consent). */
  identifiableImage: boolean;
  consentRecorded: boolean;
  mentionsPrice: boolean;
  /** Promotes a specific treatment (case kits, before/after): needs a risk/benefit balance. */
  treatmentContent?: boolean;
  /** Before/after photos are the clinical-lock originals (framing only). false = altered. */
  beforeAfterUnaltered?: boolean;
  /** Finished in Canva or Adobe Express, so Arc can't read the words on it. */
  editedOutside?: boolean;
  /**
   * strict: any regional rule blocks (kept for tests of the rules themselves).
   * signoff: regional rules become amber or red notices; only the protected rules block. The app uses this.
   */
  enforcement?: "strict" | "signoff";
}

export type FindingCategory = "claim" | "balance" | "disclosure" | "registration" | "nhs" | "consent" | "pressure" | "medicine";

export interface Finding {
  rule: string;
  severity: Severity;
  message: string;
  excerpt?: string;
  category?: FindingCategory;
  /** What to change, in plain words. */
  fix?: string;
  rating?: Rating;
  /** Can't be signed away. */
  protected?: boolean;
  /** Where the rule comes from, and when we last read it. */
  source?: { label: string; url: string; checkedOn: string };
}

/** pass: publishable after normal approval; needs_revision: blocked until fixed; needs_clinician_signoff: clinical content, a clinician must approve. */
export type ComplianceStatus = "pass" | "needs_revision" | "needs_clinician_signoff";

export interface ComplianceResult {
  region: Region;
  passed: boolean;
  status?: ComplianceStatus;
  /** One-line explanation for the card / console. */
  summary?: string;
  findings: Finding[];
  /** Suggested lines for the asset (footer / caption suffix). Which ones show is the practice's choice. */
  disclosures: string[];
  /** The worst rating among the findings. */
  rating: Rating;
  signoff: SignoffReason[];
  evaluatedAt: string;
  /** What the asset contains, so labels can be recomposed from the practice's settings at render time. */
  facts?: { patientImage: boolean; beforeAfter: boolean; price: boolean; illustrative: boolean };
}

interface PatternRule {
  id: string;
  severity: Severity;
  pattern: RegExp;
  message: string;
  category?: FindingCategory;
  fix?: string;
  /** Compliant sentence that replaces the one that broke the rule. */
  swap?: string;
}

/** The day each source page was last read by us. Update it only after reading the page again. */
export const RULES_CHECKED_ON = "2026-12-23";
export const RULES_STALE_DAYS = 90;
export const ruleIsStale = (checkedOn: string, now = new Date()) => now.getTime() - Date.parse(checkedOn) > RULES_STALE_DAYS * 86_400_000;

const src = (label: string, url: string) => ({ label, url, checkedOn: RULES_CHECKED_ON });
const SOURCES = {
  asaDental: src("ASA advice: dental", "https://www.asa.org.uk/advice-online/dental-general.html"),
  asaCosmetic: src("ASA advice: beauty and cosmetics", "https://asa.org.uk/advice-online/beauty-and-cosmetics-general.html"),
  gdc: src("GDC guidance on advertising", "https://www.gdc-uk.org/standards-guidance/standards-and-guidance/gdc-guidance-for-dental-professionals/guidance-on-advertising"),
  ahpra: src("Ahpra: advertising and the law", "https://ahpra.gov.au/Resources/Advertising-hub/Advertising-guidelines-and-other-guidance/Advertising-and-the-law.aspx"),
  ahpraCosmetic: src("Ahpra: cosmetic procedure advertising guidelines", "https://www.ahpra.gov.au/Resources/Cosmetic-surgery-hub/Cosmetic-procedure-advertising-guidelines"),
  omd: src("Decreto-Lei 238/2015", "https://www.omd.pt/content/uploads/2017/12/decreto-lei-238-2015-publicidade-saude.pdf"),
  cfo: src("Resolução CFO 196/2019", "https://website.cfo.org.br/wp-content/uploads/2019/01/Resolu%c3%a7%c3%a3o-CFO-196-2019.pdf"),
  cfoPrices: src("CFO: alterações ao Código de Ética (CADE)", "https://website.cfo.org.br/em-cumprimento-a-decisao-do-cade-cfo-realiza-alteracoes-pontuais-no-codigo-de-etica/"),
  ny: src("NY Rules of the Board of Regents, Part 29", "https://www.op.nysed.gov/title8/rules-board-regents/part-29"),
} as const;

/** Rating and source for each rule. A rule missing here is treated as amber with no source. */
const RULE_NOTICE: Record<string, { rating: Rating; source?: keyof typeof SOURCES }> = {
  "uk.pom": { rating: "red", source: "asaCosmetic" },
  "uk.specialist": { rating: "red", source: "gdc" },
  "uk.guarantee": { rating: "red", source: "asaDental" },
  "uk.absolute_safety": { rating: "red", source: "asaDental" },
  "uk.cure": { rating: "red", source: "asaDental" },
  "uk.comparative": { rating: "red", source: "asaDental" },
  "uk.nhs_misleading": { rating: "red", source: "gdc" },
  "uk.superlative": { rating: "amber", source: "asaDental" },
  "uk.painless": { rating: "amber", source: "asaDental" },
  "uk.instant": { rating: "amber", source: "asaDental" },
  "uk.miracle": { rating: "amber", source: "asaDental" },
  "uk.perfect": { rating: "amber", source: "asaDental" },
  "uk.stats": { rating: "amber", source: "asaDental" },
  "uk.urgency": { rating: "amber", source: "asaCosmetic" },
  "uk.free": { rating: "amber", source: "asaDental" },
  "uk.whitening": { rating: "amber", source: "asaDental" },
  "uk.testimonial": { rating: "amber", source: "asaDental" },
  "uk.nhs_price": { rating: "amber", source: "gdc" },
  "uk.nhs_status": { rating: "amber", source: "gdc" },
  "uk.gdc_number": { rating: "amber", source: "gdc" },
  "uk.risk_balance": { rating: "amber", source: "gdc" },
  "au.testimonial": { rating: "red", source: "ahpra" },
  "au.superlative": { rating: "amber", source: "ahpra" },
  "au.cosmetic": { rating: "amber", source: "ahpraCosmetic" },
  "pt.superlative": { rating: "amber", source: "omd" },
  "pt.raffle": { rating: "red", source: "omd" },
  "pt.price": { rating: "amber", source: "omd" },
  "br.price": { rating: "amber", source: "cfoPrices" },
  "br.guarantee": { rating: "red", source: "cfo" },
  "br.before_after": { rating: "amber", source: "cfo" },
  "us.guarantee": { rating: "red", source: "ny" },
  "us.specialist": { rating: "amber", source: "ny" },
  "us.hipaa_authorization": { rating: "amber" },
  "global.no_rules": { rating: "amber" },
  "all.phone_missing": { rating: "green" },
};

const UK_PATTERNS: PatternRule[] = [
  { id: "uk.superlative", severity: "block", category: "claim", pattern: /\b(the )?(best|no\.?\s?1|number one|leading|top[- ]rated|finest|world[- ]class)\b|(?:\bnumber[- ]1|#1)\s+(?:choice|dentists?|dental|practice|clinic|surgery|team|provider|rated|for)\b|\b(?:voted|rated|ranked|(?:is|are|'re|as|your|our|town's|city's|area's)(?:\s+the)?)\s+(?:number[- ]1|#1)(?!\.?\d)(?!\s+(?:cause|reason|thing|question|tip|rule|way|risk)\b)/i, message: "Unverifiable superlatives break CAP Code 3.7 and GDC 1.3.3. Remove or substantiate.", fix: "Describe what you do instead of ranking it.", swap: "Ask us about our team's training and experience." },
  { id: "uk.guarantee", severity: "block", category: "claim", pattern: /\b(guarantee[ds]?|100% (success|safe)|permanent(ly)? (results|fix)|risk[- ]free|never fail)\b/i, message: "Guaranteed outcomes are misleading (CAP 3.1, GDC 1.3.3).", fix: "Say what the treatment aims to do and that results vary.", swap: "Results vary, and we'll explain what treatment can and can't do for you." },
  { id: "uk.painless", severity: "block", category: "claim", pattern: /\b(pain[- ]?free|painless|no pain|won'?t hurt)\b/i, message: "Absolute pain claims are misleading.", fix: "Say 'we'll keep you comfortable' or explain the anaesthetic used.", swap: "We'll talk you through how we keep you comfortable." },
  { id: "uk.pom", severity: "block", category: "medicine", pattern: /\b(botox|botulinum|dysport|bocouture|azzalure|xeomin|anti[- ]?wrinkle (?:injections?|injectables?|treatments?|jabs?)|wrinkle[- ](?:relax\w*|injections?|jabs?|treatments?)|(?:injections?|jabs?) (?:for|to (?:treat|smooth|relax|soften)) (?:\w+ )?wrinkles)\b/i, message: "Prescription-only medicines can't be advertised to the public (Human Medicines Regs 2012, CAP 12.12).", fix: "Promote a consultation, not the medicine.", swap: "Book a consultation to talk about your options." },
  { id: "uk.specialist", severity: "block", category: "registration", pattern: /\b(?:(?:specialist|consultant)s?\s+(?:in\s+)?(?:dental\s+)?(?:implant|cosmetic|aesthetic|invisalign|smile)|(?:implant|implantology|cosmetic|aesthetic|invisalign|smile)\s+(?:specialist|consultant))/i, message: "'Specialist' is restricted to GDC specialist lists, and implantology/cosmetic dentistry are not specialties.", fix: "Use 'dentist with a special interest in…' or the clinician's qualifications.", swap: "Ask us about our dentists' qualifications and training." },
  { id: "uk.urgency", severity: "warn", category: "pressure", pattern: /\b(limited time|act now|only \d+ (places|spots) left|hurry|today only)\b/i, message: "Pressure selling in healthcare is discouraged (GDC 1.7, CMA guidance).", fix: "Remove the urgency or make sure the offer is genuine, dated and conditions are stated.", swap: "Get in touch whenever you're ready." },
  { id: "uk.free", severity: "warn", category: "claim", pattern: /\bfree\b/i, message: "If something is 'free', it must have no hidden conditions (CAP 3.17-3.23).", fix: "Make sure 'free' has no conditions, or state them.", swap: "Ask us what's included and what it costs." },
  { id: "uk.cure", severity: "block", category: "claim", pattern: /\b(cures?|reverses?) (gum disease|periodontitis|decay|cavities)\b/i, message: "Avoid cure claims.", fix: "Describe treatment and ongoing management.", swap: "We'll explain treatment and how to look after your teeth and gums." },
  { id: "uk.whitening", severity: "warn", category: "medicine", pattern: /\bwhitening\b.*\b(kit|home|strips)\b/i, message: "Tooth whitening above 0.1% hydrogen peroxide must be prescribed by a dentist after examination.", fix: "Say whitening is provided after a dental examination.", swap: "Tooth whitening is provided after a dental examination." },
  // Stricter efficacy / exaggeration rules (CAP 3.1, 3.7, 12.1; GDC 1.3.3)
  { id: "uk.instant", severity: "block", category: "claim", pattern: /\b(instant(ly)?|overnight)\s+(results?|transform\w*|fix|smiles?|straight\w*|whit\w*)\b/i, message: "'Instant'/'overnight' results overstate what treatment does.", fix: "Say how many visits treatment usually takes.", swap: "We'll explain how many visits treatment usually takes." },
  { id: "uk.miracle", severity: "block", category: "claim", pattern: /\b(miracle|magic(al)?|revolutionary|breakthrough|life[- ]chang\w*)\b/i, message: "Exaggerated efficacy language is misleading in healthcare advertising (CAP 3.1, 12.1).", fix: "Use plain, factual descriptions.", swap: "We'll explain clearly what treatment involves." },
  { id: "uk.perfect", severity: "warn", category: "claim", pattern: /\b(perfect|flawless|dream|celebrity)\s+(smile|teeth|results?)\b/i, message: "Implies an ideal outcome everyone can expect.", fix: "Say what the treatment can improve, and that results vary.", swap: "We'll talk about what treatment could change, and what it can't." },
  { id: "uk.absolute_safety", severity: "block", category: "claim", pattern: /\b(completely|totally|entirely|100%)\s+safe\b|\bno\s+(risks?|side[- ]effects?)\b|\bsafe for everyone\b/i, message: "Every treatment carries some risk; absolute safety claims are misleading (CAP 12.1).", fix: "Say the treatment is well established and that your dentist will explain the risks.", swap: "We'll explain the risks and benefits before you decide." },
  { id: "uk.comparative", severity: "block", category: "claim", pattern: /\b(better|cheaper|safer|faster|more effective)\s+than\s+(other|any|most|the rest|competitors?|elsewhere)\b|\bunbeatable\b/i, message: "Comparative claims need objective, verifiable evidence (CAP 3.33-3.38).", fix: "Remove the comparison.", swap: "Ask us how we work and what to expect." },
  { id: "uk.stats", severity: "warn", category: "claim", pattern: /\b\d{1,3}(\.\d+)?\s?%\s+(of patients|success|satisfaction|happier|whiter|straighter|faster)/i, message: "Figures need documentary evidence (CAP 3.7, 12.1).", fix: "Cite the source or remove the figure.", swap: "We'll talk you through what to expect." },
  { id: "uk.testimonial", severity: "warn", category: "claim", pattern: /(★|\b5[- ]star\b|\btestimonials?\b|\breviews? say\b|\bour patients say\b)/i, message: "Testimonials must be genuine, held on file and not imply results everyone will get (CAP 3.45-3.52).", fix: "Keep evidence of the review, and add 'individual results vary'.", swap: "Ask us anything about treatment." },
];

// Words that show risks, limits or alternatives are acknowledged (risk/benefit balance).
const BALANCE = /\b(risks?|side[- ]effects?|sensitiv\w*|not (suitable|right) for everyone|alternatives?|limitations?|may (need|require)|results vary|varies|depends on|depending on|assessment|consultation|suitab\w*)\b/i;

const AU_PATTERNS: PatternRule[] = [
  { id: "au.testimonial", severity: "block", category: "claim", pattern: /(\b(testimonials?|reviews?|5[- ]stars?|our patients say)\b|★)/i, message: "National Law s133: advertising a regulated health service can't use testimonials about clinical care.", fix: "Remove the testimonial or review.", swap: "Ask us anything about treatment." },
  { id: "au.superlative", severity: "block", category: "claim", pattern: /\b(best|leading|top|guarantee[ds]?|painless|pain[- ]free)\b/i, message: "National Law s133: advertising must not mislead or create an unreasonable expectation of benefit.", fix: "Describe what you do, without ranking or promising.", swap: "We'll explain what treatment can and can't do for you." },
  { id: "au.cosmetic", severity: "warn", category: "claim", pattern: /\b(cosmetic|makeover|transform\w*)\b/i, message: "Ahpra's cosmetic procedure advertising guidelines may apply (in force from September 2025): no idealised imagery, no trivialising, nothing aimed at under-18s.", fix: "Describe the procedure plainly, with its risks." , swap: "We'll explain the procedure and its risks before you decide." },
];

const PT_PATTERNS: PatternRule[] = [
  { id: "pt.superlative", severity: "block", category: "claim", pattern: /(?<![\p{L}])(o melhor|a melhor|líder|garantid[oa]s?|sem dor|best|guarantee[ds]?|painless)(?![\p{L}])/iu, message: "DL 238/2015: a publicidade em saúde não pode ser enganosa nem criar expectativas infundadas.", fix: "Descreva o que faz, sem comparar nem prometer.", swap: "Explicamos o que o tratamento pode e não pode fazer por si." },
  { id: "pt.raffle", severity: "block", category: "pressure", pattern: /(?<![\p{L}])(sorteios?|passatempos?|concursos?|raffle|giveaway|prize draw)(?![\p{L}])/iu, message: "DL 238/2015: não são permitidos sorteios ou concursos com atos de saúde como prémio.", fix: "Retire o sorteio.", swap: "Fale connosco para marcar uma avaliação." },
  { id: "pt.price", severity: "warn", category: "claim", pattern: /€\s?\d|\d\s?€|grátis|gratuit|desconto/i, message: "DL 238/2015: preços, descontos e ofertas têm de indicar as condições de forma clara.", fix: "Indique as condições completas.", swap: "Peça-nos um orçamento completo antes de decidir." },
];

const BR_PATTERNS: PatternRule[] = [
  { id: "br.price", severity: "block", category: "claim", pattern: /R\$\s?\d|preço|promoç|desconto|grátis/i, message: "A regra sobre anunciar preços e descontos mudou após decisão do CADE e não está clara. Confirme com o seu CRO.", fix: "Retire o preço ou confirme com o CRO.", swap: "Fale conosco para conhecer as opções de tratamento." },
  { id: "br.guarantee", severity: "block", category: "claim", pattern: /(?<![\p{L}])(garantid\p{L}*|o melhor|a melhor|sem dor)(?![\p{L}])/iu, message: "CFO: vedado prometer resultados ou usar expressões sensacionalistas.", fix: "Descreva o tratamento sem prometer resultado.", swap: "Explicamos o que o tratamento pode e não pode fazer por você." },
];

const US_PATTERNS: PatternRule[] = [
  { id: "us.guarantee", severity: "block", category: "claim", pattern: /\b(guarantee[ds]?|best|painless|pain[- ]free|risk[- ]free)\b/i, message: "New York (8 NYCRR 29.1): advertising that guarantees satisfaction, claims superiority that can't be proved, or misleads is unprofessional conduct. Other states have their own rules.", fix: "Remove the guarantee or ranking.", swap: "We'll explain what treatment can and can't do for you." },
  { id: "us.specialist", severity: "block", category: "registration", pattern: /\bspecialists?\b/i, message: "New York: only claim to be a specialist in a recognised specialty you're qualified in. Other states have their own rules.", fix: "Use your qualifications instead.", swap: "Ask us about our dentists' qualifications and training." },
];

// Words that mean the asset says something clinical, so a named owner or clinician approves it.
const CLINICAL = /\b(implants?|veneers?|bonding|whiten\w*|bleach\w*|aligners?|invisalign|braces|orthodont\w*|crowns?|bridges?|dentures?|root canal|endodont\w*|fillings?|extract\w*|wisdom t\w+|surg\w+|sedation|an(a)?esth\w*|graft\w*|sinus lift|gum disease|gingivitis|periodont\w*|plaque|tartar|decay|cavit\w+|fluoride|enamel|erosion|sensitiv\w*|infection|abscess|oral cancer|bad breath|halitosis|tooth ?ache|toothpaste|hygien\w*|scal(e|ing) and polish|check[- ]?ups?|x[- ]?rays?|scans?|treatments?|procedures?|diagnos\w*|symptoms?|pain\w*|heal\w*|cur(e|es|ed)|prevent\w*|risks?|clinical\w*|evidence|botox|filler|implantes?|facetas?|branqueamento|clareamento|aparelhos?|tratamentos?|cirurgia|gengiv\w*|cáries?|dor)\b/i;
const OFFER = /(£|€|R?\$)\s?\d|\b\d+\s?% (off|discount|finance|apr)|\b(free|complimentary|discount\w*|offers?|sale|save|voucher|promo\w*|deal|package price|from only|finance|interest[- ]free|price[sd]?|fees?|cost\w*|giveaway|competition|win a|grátis|gratuit\w*|descontos?|promoç\w*|preços?)\b/i;

/** Prescription-only medicines, by name or by description: always a clinician's decision. */
const MEDICINE = UK_PATTERNS.find((r) => r.id === "uk.pom")!.pattern;

export function signoffReasons(text: string, f: { patientCase: boolean; treatmentContent: boolean; editedOutside: boolean }): SignoffReason[] {
  const out: SignoffReason[] = [];
  if (f.patientCase) out.push("patient_case");
  if (f.treatmentContent || CLINICAL.test(text) || MEDICINE.test(text)) out.push("clinical_claim");
  if (OFFER.test(text)) out.push("offer");
  if (f.editedOutside) out.push("edited_outside");
  return out;
}

// Reviews: Arc keeps no store of genuine ones, so it can't tell a real quote from an invented one.
const REVIEW_QUOTE = /★|\b([Oo]ur|[Hh]appy) patients? (say|said)\b|["“][^"”\n]{12,}["”]\s*[-–—,]?\s*(?:\p{Lu}[\p{Ll}]+(?:\s\p{Lu}\.?)?|a (?:happy |real |recent )?patient)\b/u;
// Words that present a picture as a real patient's outcome.
const RESULT_CLAIM = /\bbefore\s*(and|&|\/|to|→)\s*after\b(?!\s+(your|the|each|every|meals?|treatment|eating|surgery|brushing|appointments?|visits?))|\b(real|actual|our|one) patient'?s?\b.{0,30}\b(results?|smile|case|transformation|teeth)\b|\breal results?\b|\bsee (his|her|their) (new )?(smile|results?)\b/i;

const PATTERNS: Record<Region, PatternRule[]> = { global: [], uk: UK_PATTERNS, au: AU_PATTERNS, eu: PT_PATTERNS, br: BR_PATTERNS, us: US_PATTERNS };

export const ALL_REGIONS: Region[] = ["global", "uk", "eu", "br", "us", "au"];

/** Every region is available. REGION_MODULES may still narrow the list if it's set. */
export function enabledRegions(raw: string | undefined): Region[] {
  if (!raw?.trim()) return ALL_REGIONS;
  const list = raw.split(",").map((s) => s.trim().toLowerCase()).filter((s): s is Region => (ALL_REGIONS as string[]).includes(s));
  return list.length ? [...new Set<Region>(["global", ...list])] : ALL_REGIONS;
}

/** The rules nobody can sign away: consent for patient images, no AI-made or altered results shown as real, no invented reviews. */
export const PATIENT_PROTECTIONS = new Set(["uk.before_after_consent", "uk.before_after_altered", "all.identifiable_consent", "us.hipaa_authorization", "all.before_after_consent", "all.before_after_altered", "all.patient_consent", "all.ai_result", "all.invented_review"]);

function excerpt(text: string, m: RegExpExecArray): string {
  const start = Math.max(0, m.index - 30);
  return `${start > 0 ? "…" : ""}${text.slice(start, m.index + m[0].length + 30).trim()}…`;
}

export function checkCompliance(text: string, c: ComplianceContext): ComplianceResult {
  const findings: Finding[] = [];
  for (const rule of PATTERNS[c.region]) {
    const m = new RegExp(rule.pattern.source, rule.pattern.flags.replace("g", "")).exec(text);
    if (m) findings.push({ rule: rule.id, severity: rule.severity, message: rule.message, excerpt: excerpt(text, m), category: rule.category, fix: rule.fix });
  }

  const disclosures: string[] = [];
  if (c.region === "uk") {
    const named = c.clinicians.filter((x) => x.name.trim());
    for (const cl of named) {
      if (!cl.registration || !/^\d{4,6}$/.test(cl.registration)) {
        findings.push({ rule: "uk.gdc_number", severity: "block", category: "registration", message: `GDC guidance: include ${cl.name}'s GDC registration number.`, fix: `Add ${cl.name}'s GDC number in Clinicians.` });
      }
    }
    if (!c.nhsStatus) {
      findings.push({ rule: "uk.nhs_status", severity: "block", category: "nhs", message: "State whether treatment is NHS, private or both (GDC guidance on advertising).", fix: "Set NHS/private status in Practice details." });
    }
    // NHS vs private clarity.
    if (c.nhsStatus === "private" && /\bNHS\b/.test(text) && !/\b(not (available )?on the NHS|private(ly)?)\b/i.test(text)) {
      findings.push({ rule: "uk.nhs_misleading", severity: "block", category: "nhs", message: "Mentions the NHS but the practice is private only; this could imply NHS availability.", fix: "Remove the NHS reference or say the treatment is private." });
    }
    if (c.nhsStatus === "mixed" && c.mentionsPrice && !/\b(private(ly)?|NHS band)\b/i.test(text)) {
      findings.push({ rule: "uk.nhs_price", severity: "warn", category: "nhs", message: "Prices are shown at a mixed practice without saying whether they're NHS or private.", fix: "Say 'private fee' or the NHS band." });
    }
    // Risk/benefit balance for treatment promotion.
    if ((c.treatmentContent || c.isBeforeAfter) && !BALANCE.test(text)) {
      findings.push({ rule: "uk.risk_balance", severity: "block", category: "balance", message: "Treatment promotion must give a balanced picture: risks, limitations or alternatives (GDC 1.3.3, CAP 12.1).", fix: "Add a short 'Is it right for you?' line on risks and alternatives." });
    }
    // Before/after photos.
    if (c.isBeforeAfter && !c.consentRecorded) {
      findings.push({ rule: "uk.before_after_consent", severity: "block", category: "consent", message: "Before/after photos need the patient's recorded consent for marketing.", fix: "Confirm consent for this case in the Studio." });
    }
    if (c.isBeforeAfter && c.beforeAfterUnaltered === false) {
      findings.push({ rule: "uk.before_after_altered", severity: "block", category: "claim", message: "Before/after photos must not be retouched or enhanced (CAP 3.1, 12.1).", fix: "Use the original before/after photos (crop only)." });
    }
    const status = c.nhsStatus === "nhs" ? "NHS" : c.nhsStatus === "private" ? "Private" : c.nhsStatus === "mixed" ? "NHS & private" : null;
    const regs = named.filter((x) => x.registration).map((x) => `${x.name} GDC ${x.registration}`);
    disclosures.push([c.practiceName, status, ...regs].filter(Boolean).join(" · "));
    if (c.isBeforeAfter || c.usesPatientImage) disclosures.push("Individual results vary. Photo shared with patient consent.");
    if (c.mentionsPrice) disclosures.push("Prices from; final cost confirmed after a clinical assessment.");
    if (c.illustrativeImages) disclosures.push("Images are illustrative, not patient results.");
  }
  if (c.region === "au" && (c.isBeforeAfter || c.usesPatientImage)) {
    disclosures.push("Individual results vary. Any surgical or invasive procedure carries risks; seek a second opinion.");
  }
  if (c.region === "us" && c.usesPatientImage) {
    findings.push({ rule: "us.hipaa_authorization", severity: c.consentRecorded ? "warn" : "block", message: "HIPAA 45 CFR 164.508: marketing use of a patient photo needs signed authorization (and NY S.9269/A.10357 health-data consent once in force)." });
  }
  if (c.region === "br" && c.isBeforeAfter) {
    findings.push({ rule: "br.before_after", severity: "warn", message: "CFO Res. 196/2019: antes/depois só com finalidade educativa, autorização do paciente e sem promessa de resultado." });
  }
  if (c.identifiableImage && !c.consentRecorded) {
    findings.push({ rule: "all.identifiable_consent", severity: "block", category: "consent", message: "This image identifies the patient and no marketing consent is recorded in the Vault.", fix: "Record consent in the Vault or use an anonymised photo." });
  }

  // Patient protections apply in every region, including "global" (which has no rule pack).
  if (c.region !== "uk") {
    if (c.isBeforeAfter && c.usesPatientImage && !c.consentRecorded && !findings.some((f) => f.category === "consent")) {
      findings.push({ rule: "all.before_after_consent", severity: "block", category: "consent", message: "Before/after photos of a real patient need their recorded consent.", fix: "Record the patient's consent for this case." });
    }
    if (c.isBeforeAfter && c.beforeAfterUnaltered === false) {
      findings.push({ rule: "all.before_after_altered", severity: "block", category: "claim", message: "Real before/after results can't be retouched or enhanced.", fix: "Use the original photos (crop and rotate only)." });
    }
  }

  if (c.usesPatientImage && !c.consentRecorded && !findings.some((f) => f.category === "consent" || f.rule === "us.hipaa_authorization")) {
    findings.push({ rule: "all.patient_consent", severity: "block", category: "consent", message: "This patient hasn't given recorded consent for marketing.", fix: "Record the patient's consent for this case." });
  }
  if (c.illustrativeImages && RESULT_CLAIM.test(text)) {
    findings.push({ rule: "all.ai_result", severity: "block", category: "claim", message: "AI-made or library pictures can't be shown as a real patient's result.", fix: "Use the patient's own photos with consent, or remove the before/after or result wording." });
  }
  if (REVIEW_QUOTE.test(text)) {
    findings.push({ rule: "all.invented_review", severity: "block", category: "claim", message: "Arc can't confirm this review is real, so it can't be used.", fix: "Remove the quote or stars. You can link to your reviews page instead." });
  }

  // A reminder, not a notice: it's shown beside the draft and never blocks approval.
  if (text.includes(PHONE_MISSING)) {
    findings.push({ rule: "all.phone_missing", severity: "warn", category: "disclosure", message: `No phone number is saved, so this says "${PHONE_MISSING}".`, fix: "Edit the text and put your number in. Save your number on the Enquiries page and new drafts will include it." });
  }

  const signoffMode = c.enforcement === "signoff";
  const signoff = signoffReasons(text, { patientCase: c.usesPatientImage || c.isBeforeAfter, treatmentContent: Boolean(c.treatmentContent), editedOutside: Boolean(c.editedOutside) });
  if (signoffMode && c.region === "global" && signoff.length) {
    findings.push({ rule: "global.no_rules", severity: "warn", category: "claim", message: "Arc holds no checked advertising rules for your country, so it can't tell you whether this is allowed.", fix: "Take local advice, or ask Arc to set your country." });
  }
  for (const f of findings) {
    f.protected = PATIENT_PROTECTIONS.has(f.rule) && f.severity === "block";
    const n = RULE_NOTICE[f.rule];
    f.rating = f.protected ? "red" : (n?.rating ?? "amber");
    if (n?.source) f.source = SOURCES[n.source];
    if (signoffMode && !f.protected) f.severity = "warn";
  }
  const rating: Rating = findings.some((f) => f.rating === "red") ? "red" : findings.some((f) => f.rating !== "green") ? "amber" : "green";
  const passed = !findings.some((f) => f.severity === "block");
  const clinicalSignoff = signoffMode ? signoff.length > 0 || rating !== "green" : c.usesPatientImage || c.isBeforeAfter || Boolean(c.treatmentContent);
  const status: ComplianceStatus = !passed ? "needs_revision" : clinicalSignoff ? "needs_clinician_signoff" : "pass";
  const facts = { patientImage: c.usesPatientImage, beforeAfter: c.isBeforeAfter, price: c.mentionsPrice, illustrative: Boolean(c.illustrativeImages) };
  const summary = signoffMode ? noticeSummary(passed, rating, signoff) : complianceSummary(status, findings);
  return { region: c.region, passed, status, summary, findings, disclosures: disclosures.filter(Boolean), facts, rating, signoff, evaluatedAt: new Date().toISOString() };
}

/** Adds a stop when the words can't fit the design at a readable size. Nothing is ever cut to make it fit. */
export function withFitCheck(r: ComplianceResult, tooLong: Array<"headline" | "text">): ComplianceResult {
  if (!tooLong.length) return r;
  const message = `The ${tooLong.join(" and the ")} ${tooLong.length > 1 ? "are" : "is"} too long for this design. Shorten ${tooLong.length > 1 ? "them" : "it"}.`;
  const finding: Finding = { rule: TEXT_TOO_LONG, severity: "block", category: "claim", rating: "amber", protected: false, message, fix: "Shorten the words, then save." };
  return { ...r, findings: [finding, ...r.findings], passed: false, status: "needs_revision", rating: r.rating === "red" ? "red" : "amber", summary: message };
}
export const TEXT_TOO_LONG = "all.text_too_long";

export function noticeSummary(passed: boolean, rating: Rating, signoff: SignoffReason[]): string {
  if (!passed) return "This breaks a patient-protection rule. It has to change before it can be used.";
  if (rating === "red") return "Red notice: edit it or switch to the compliant wording. Arc won't post this.";
  if (rating === "amber") return "Amber notice: edit it, switch the wording, or the practice owner signs and takes responsibility.";
  return signoff.length ? "No notices. The owner or a clinician approves it." : "No notices.";
}

export function complianceSummary(status: ComplianceStatus, findings: Finding[]): string {
  const blocks = findings.filter((f) => f.severity === "block");
  const warns = findings.filter((f) => f.severity === "warn");
  if (status === "needs_revision") return `Needs revision: ${blocks.length} issue${blocks.length === 1 ? "" : "s"} (${[...new Set(blocks.map((b) => b.category ?? "claim"))].join(", ")}).`;
  const w = warns.length ? ` ${warns.length} point${warns.length === 1 ? "" : "s"} to double-check.` : "";
  return status === "needs_clinician_signoff" ? `Passed checks; clinical content, so a clinician must approve.${w}` : `Passed checks.${w}`;
}

// ---------------------------------------------------------------- switch wording

const SENTENCE = /[^.!?\n]+[.!?]*[)"”’]*\s*|\n+/g;

/** Replaces each sentence that breaks a rule with that rule's compliant sentence. Text with no notice is untouched. */
export function compliantText(text: string, region: Region, used = new Set<string>()): string {
  return (text.match(SENTENCE) ?? [])
    .map((s) => {
      const rule = PATTERNS[region].find((r) => r.swap && new RegExp(r.pattern.source, r.pattern.flags.replace("g", "")).test(s));
      if (!rule) return s;
      const tail = /\s*$/.exec(s)?.[0] ?? "";
      if (used.has(rule.swap!)) return tail.includes("\n") ? tail : "";
      used.add(rule.swap!);
      return rule.swap + tail;
    })
    .join("")
    .trim();
}

/** The balance line the UK rules ask for on treatment content. */
export const BALANCE_LINE = "Every treatment has risks and alternatives. We'll go through them at your consultation.";

/** Every compliant sentence Arc can swap in, for tests. */
export const swapsFor = (region: Region) => PATTERNS[region].flatMap((r) => (r.swap ? [{ rule: r.id, swap: r.swap }] : []));
