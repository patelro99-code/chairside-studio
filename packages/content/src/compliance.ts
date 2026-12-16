/**
 * Region compliance modules. Each module is a list of deterministic rules run
 * over generated copy plus a required-disclosure builder. UK (GDC Standards +
 * GDC guidance on advertising, ASA/CAP Code incl. the prescription-only
 * medicine ban, HCPC-style title protection) is live. PT, BR, AU and NY ship
 * behind region flags as starter rule sets for local-counsel review.
 *
 * These checks are guard rails, not legal advice: every asset still needs a
 * registrant's approval before publishing.
 */

/** "global" has no regional rule pack: only the patient protections apply. */
export type Region = "global" | "uk" | "eu" | "br" | "us" | "au";
export type Severity = "block" | "warn";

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
  /**
   * strict: regional rules block approval (the original behaviour, kept for tests and opt-in use).
   * advisory: regional rules become suggestions; only the patient protections block. The app runs advisory.
   */
  enforcement?: "strict" | "advisory";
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
}

const UK_PATTERNS: PatternRule[] = [
  { id: "uk.superlative", severity: "block", category: "claim", pattern: /\b(the )?(best|no\.?\s?1|number one|leading|top[- ]rated|finest|world[- ]class)\b/i, message: "Unverifiable superlatives break CAP Code 3.7 and GDC 1.3.3. Remove or substantiate.", fix: "Describe what you do instead of ranking it." },
  { id: "uk.guarantee", severity: "block", category: "claim", pattern: /\b(guarantee[ds]?|100% (success|safe)|permanent(ly)? (results|fix)|risk[- ]free|never fail)\b/i, message: "Guaranteed outcomes are misleading (CAP 3.1, GDC 1.3.3).", fix: "Say what the treatment aims to do and that results vary." },
  { id: "uk.painless", severity: "block", category: "claim", pattern: /\b(pain[- ]?free|painless|no pain|won'?t hurt)\b/i, message: "Absolute pain claims are misleading.", fix: "Say 'we'll keep you comfortable' or explain the anaesthetic used." },
  { id: "uk.pom", severity: "block", category: "medicine", pattern: /\b(botox|botulinum|dysport|bocouture|azzalure|xeomin|anti[- ]wrinkle injections?)\b/i, message: "Prescription-only medicines can't be advertised to the public (Human Medicines Regs 2012, CAP 12.12).", fix: "Promote a consultation, not the medicine." },
  { id: "uk.specialist", severity: "block", category: "registration", pattern: /\b(?:(?:specialist|consultant)\s+(?:in\s+)?(?:implant|cosmetic|aesthetic|invisalign|smile)|(?:implant|implantology|cosmetic|aesthetic|invisalign|smile)\s+(?:specialist|consultant))/i, message: "'Specialist' is restricted to GDC specialist lists, and implantology/cosmetic dentistry are not specialties.", fix: "Use 'dentist with a special interest in…' or the clinician's qualifications." },
  { id: "uk.urgency", severity: "warn", category: "pressure", pattern: /\b(limited time|act now|only \d+ (places|spots) left|hurry|today only)\b/i, message: "Pressure selling in healthcare is discouraged (GDC 1.7, CMA guidance).", fix: "Remove the urgency or make sure the offer is genuine, dated and conditions are stated." },
  { id: "uk.free", severity: "warn", category: "claim", pattern: /\bfree\b/i, message: "If something is 'free', it must have no hidden conditions (CAP 3.17-3.23).", fix: "Make sure 'free' has no conditions, or state them." },
  { id: "uk.cure", severity: "block", category: "claim", pattern: /\b(cures?|reverses?) (gum disease|periodontitis|decay|cavities)\b/i, message: "Avoid cure claims.", fix: "Describe treatment and ongoing management." },
  { id: "uk.whitening", severity: "warn", category: "medicine", pattern: /\bwhitening\b.*\b(kit|home|strips)\b/i, message: "Tooth whitening above 0.1% hydrogen peroxide must be prescribed by a dentist after examination.", fix: "Say whitening is provided after a dental examination." },
  // Stricter efficacy / exaggeration rules (CAP 3.1, 3.7, 12.1; GDC 1.3.3)
  { id: "uk.instant", severity: "block", category: "claim", pattern: /\b(instant(ly)?|overnight)\s+(results?|transform\w*|fix|smiles?|straight\w*|whit\w*)\b/i, message: "'Instant'/'overnight' results overstate what treatment does.", fix: "Say how many visits treatment usually takes." },
  { id: "uk.miracle", severity: "block", category: "claim", pattern: /\b(miracle|magic(al)?|revolutionary|breakthrough|life[- ]chang\w*)\b/i, message: "Exaggerated efficacy language is misleading in healthcare advertising (CAP 3.1, 12.1).", fix: "Use plain, factual descriptions." },
  { id: "uk.perfect", severity: "warn", category: "claim", pattern: /\b(perfect|flawless|dream|celebrity)\s+(smile|teeth|results?)\b/i, message: "Implies an ideal outcome everyone can expect.", fix: "Say what the treatment can improve, and that results vary." },
  { id: "uk.absolute_safety", severity: "block", category: "claim", pattern: /\b(completely|totally|entirely|100%)\s+safe\b|\bno\s+(risks?|side[- ]effects?)\b|\bsafe for everyone\b/i, message: "Every treatment carries some risk; absolute safety claims are misleading (CAP 12.1).", fix: "Say the treatment is well established and that your dentist will explain the risks." },
  { id: "uk.comparative", severity: "block", category: "claim", pattern: /\b(better|cheaper|safer|faster|more effective)\s+than\s+(other|any|most|the rest|competitors?|elsewhere)\b|\bunbeatable\b/i, message: "Comparative claims need objective, verifiable evidence (CAP 3.33-3.38).", fix: "Remove the comparison." },
  { id: "uk.stats", severity: "warn", category: "claim", pattern: /\b\d{1,3}(\.\d+)?\s?%\s+(of patients|success|satisfaction|happier|whiter|straighter|faster)/i, message: "Figures need documentary evidence (CAP 3.7, 12.1).", fix: "Cite the source or remove the figure." },
  { id: "uk.testimonial", severity: "warn", category: "claim", pattern: /(★|\b5[- ]star\b|\btestimonials?\b|\breviews? say\b|\bour patients say\b)/i, message: "Testimonials must be genuine, held on file and not imply results everyone will get (CAP 3.45-3.52).", fix: "Keep evidence of the review, and add 'individual results vary'." },
];

// Words that show risks, limits or alternatives are acknowledged (risk/benefit balance).
const BALANCE = /\b(risks?|side[- ]effects?|sensitiv\w*|not (suitable|right) for everyone|alternatives?|limitations?|may (need|require)|results vary|varies|depends on|depending on|assessment|consultation|suitab\w*)\b/i;

const AU_PATTERNS: PatternRule[] = [
  { id: "au.testimonial", severity: "block", pattern: /\b(testimonial|review|★|5 stars?|our patients say)\b/i, message: "AHPRA s133: no testimonials about clinical aspects of care." },
  { id: "au.superlative", severity: "block", pattern: /\b(best|leading|top|guarantee)\b/i, message: "AHPRA advertising guidelines prohibit misleading superlatives and guarantees." },
  { id: "au.cosmetic", severity: "warn", pattern: /\b(cosmetic|makeover|transform)\b/i, message: "Check the 2023 AHPRA cosmetic procedure advertising guidelines (no idealised imagery, no targeting under-18s)." },
];

const PT_PATTERNS: PatternRule[] = [
  { id: "pt.superlative", severity: "block", pattern: /\b(o melhor|a melhor|líder|garantid[oa]s?|best|guarantee)\b/i, message: "OMD Código Deontológico: publicidade não pode ser enganosa nem comparativa." },
  { id: "pt.price", severity: "warn", pattern: /€\s?\d|\d\s?€|grátis|gratuit/i, message: "Preços e ofertas: confirmar conformidade com a ERS e o regulamento de publicidade em saúde (DL 238/2015)." },
];

const BR_PATTERNS: PatternRule[] = [
  { id: "br.price", severity: "block", pattern: /R\$\s?\d|preço|promoç|desconto|grátis/i, message: "CFO (Res. 196/2019, CEO art. 44): proibido anunciar preços, descontos ou promoções." },
  { id: "br.guarantee", severity: "block", pattern: /\b(garantid|o melhor|sem dor|resultado garantido)/i, message: "CEO: vedado prometer resultados ou usar expressões sensacionalistas." },
];

const US_PATTERNS: PatternRule[] = [
  { id: "us.guarantee", severity: "block", pattern: /\b(guarantee[ds]?|best|painless|risk[- ]free)\b/i, message: "NY Education Law §6530 / 8 NYCRR 29.1: false or misleading advertising is professional misconduct." },
  { id: "us.specialist", severity: "block", pattern: /\bspecialist\b/i, message: "NY: 'specialist' only for ADA-recognised specialties with qualifying training." },
];

const PATTERNS: Record<Region, PatternRule[]> = { global: [], uk: UK_PATTERNS, au: AU_PATTERNS, eu: PT_PATTERNS, br: BR_PATTERNS, us: US_PATTERNS };

export const ALL_REGIONS: Region[] = ["global", "uk", "eu", "br", "us", "au"];

/** Every region is available. REGION_MODULES may still narrow the list if it's set. */
export function enabledRegions(raw: string | undefined): Region[] {
  if (!raw?.trim()) return ALL_REGIONS;
  const list = raw.split(",").map((s) => s.trim().toLowerCase()).filter((s): s is Region => (ALL_REGIONS as string[]).includes(s));
  return list.length ? [...new Set<Region>(["global", ...list])] : ALL_REGIONS;
}

/**
 * The only rules that still stop approval in advisory mode. They protect patients rather than
 * enforce one country's advertising code: consent to use a real patient's images, and real
 * before/after results never being retouched.
 */
export const PATIENT_PROTECTIONS = new Set(["uk.before_after_consent", "uk.before_after_altered", "all.identifiable_consent", "us.hipaa_authorization", "all.before_after_consent", "all.before_after_altered"]);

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

  const advisory = c.enforcement === "advisory";
  if (advisory) for (const f of findings) if (f.severity === "block" && !PATIENT_PROTECTIONS.has(f.rule)) f.severity = "warn";
  const passed = !findings.some((f) => f.severity === "block");
  const clinicalSignoff = !advisory && (c.usesPatientImage || c.isBeforeAfter || Boolean(c.treatmentContent));
  const status: ComplianceStatus = !passed ? "needs_revision" : clinicalSignoff ? "needs_clinician_signoff" : "pass";
  const facts = { patientImage: c.usesPatientImage, beforeAfter: c.isBeforeAfter, price: c.mentionsPrice, illustrative: Boolean(c.illustrativeImages) };
  return { region: c.region, passed, status, summary: complianceSummary(status, findings, advisory), findings, disclosures: disclosures.filter(Boolean), facts };
}

export function complianceSummary(status: ComplianceStatus, findings: Finding[], advisory = false): string {
  if (advisory && status === "pass") {
    const n = findings.filter((f) => f.severity === "warn").length;
    return n ? `Ready. ${n} suggestion${n === 1 ? "" : "s"} you can take or leave.` : "Ready.";
  }
  const blocks = findings.filter((f) => f.severity === "block");
  const warns = findings.filter((f) => f.severity === "warn");
  if (status === "needs_revision") return `Needs revision: ${blocks.length} issue${blocks.length === 1 ? "" : "s"} (${[...new Set(blocks.map((b) => b.category ?? "claim"))].join(", ")}).`;
  const w = warns.length ? ` ${warns.length} point${warns.length === 1 ? "" : "s"} to double-check.` : "";
  return status === "needs_clinician_signoff" ? `Passed checks; clinical content, so a clinician must approve.${w}` : `Passed checks.${w}`;
}
