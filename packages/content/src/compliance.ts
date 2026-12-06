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

export type Region = "uk" | "eu" | "br" | "us" | "au";
export type Severity = "block" | "warn";

export interface ComplianceContext {
  region: Region;
  practiceName: string;
  nhsStatus: "nhs" | "mixed" | "private" | null;
  /** Registrants named in the asset; UK needs GDC numbers. */
  clinicians: Array<{ name: string; registration: string | null; specialistList?: string | null }>;
  usesPatientImage: boolean;
  isBeforeAfter: boolean;
  /** Vault/identifiable image present (needs recorded consent). */
  identifiableImage: boolean;
  consentRecorded: boolean;
  mentionsPrice: boolean;
}

export interface Finding {
  rule: string;
  severity: Severity;
  message: string;
  excerpt?: string;
}

export interface ComplianceResult {
  region: Region;
  passed: boolean;
  findings: Finding[];
  /** Text that must appear on the asset (footer / caption suffix). */
  disclosures: string[];
}

interface PatternRule {
  id: string;
  severity: Severity;
  pattern: RegExp;
  message: string;
}

const UK_PATTERNS: PatternRule[] = [
  { id: "uk.superlative", severity: "block", pattern: /\b(the )?(best|no\.?\s?1|number one|leading|top[- ]rated|finest|world[- ]class)\b/i, message: "Unverifiable superlatives break CAP Code 3.7 and GDC 1.3.3. Remove or substantiate." },
  { id: "uk.guarantee", severity: "block", pattern: /\b(guarantee[ds]?|100% (success|safe)|permanent(ly)? (results|fix)|risk[- ]free|never fail)\b/i, message: "Guaranteed outcomes are misleading (CAP 3.1, GDC 1.3.3)." },
  { id: "uk.painless", severity: "block", pattern: /\b(pain[- ]?free|painless|no pain|won'?t hurt)\b/i, message: "Absolute pain claims are misleading; say 'we'll keep you comfortable'." },
  { id: "uk.pom", severity: "block", pattern: /\b(botox|botulinum|dysport|bocouture|azzalure|xeomin|anti[- ]wrinkle injections?)\b/i, message: "Prescription-only medicines can't be advertised to the public (Human Medicines Regs 2012, CAP 12.12). Promote a consultation instead." },
  { id: "uk.specialist", severity: "block", pattern: /\b(?:(?:specialist|consultant)\s+(?:in\s+)?(?:implant|cosmetic|aesthetic|invisalign|smile)|(?:implant|implantology|cosmetic|aesthetic|invisalign|smile)\s+(?:specialist|consultant))/i, message: "'Specialist' is restricted to GDC specialist lists, and implantology/cosmetic dentistry are not specialties." },
  { id: "uk.urgency", severity: "warn", pattern: /\b(limited time|act now|only \d+ (places|spots) left|hurry|today only)\b/i, message: "Pressure selling in healthcare is discouraged (GDC 1.7, CMA guidance). Make sure any offer is genuine and dated." },
  { id: "uk.free", severity: "warn", pattern: /\bfree\b/i, message: "If something is 'free', it must have no hidden conditions (CAP 3.17-3.23)." },
  { id: "uk.cure", severity: "block", pattern: /\b(cures?|reverses?) (gum disease|periodontitis|decay|cavities)\b/i, message: "Avoid cure claims; describe treatment and management." },
  { id: "uk.whitening", severity: "warn", pattern: /\bwhitening\b.*\b(kit|home|strips)\b/i, message: "Tooth whitening above 0.1% hydrogen peroxide must be prescribed by a dentist after examination. Say so." },
];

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

const PATTERNS: Record<Region, PatternRule[]> = { uk: UK_PATTERNS, au: AU_PATTERNS, eu: PT_PATTERNS, br: BR_PATTERNS, us: US_PATTERNS };

/** Regions whose modules are switched on for generation (env REGION_MODULES, default uk). */
export function enabledRegions(raw: string | undefined): Region[] {
  const all: Region[] = ["uk", "eu", "br", "us", "au"];
  const list = (raw ?? "uk").split(",").map((s) => s.trim().toLowerCase()).filter((s): s is Region => (all as string[]).includes(s));
  return list.length ? [...new Set(list)] : ["uk"];
}

function excerpt(text: string, m: RegExpExecArray): string {
  const start = Math.max(0, m.index - 30);
  return `${start > 0 ? "…" : ""}${text.slice(start, m.index + m[0].length + 30).trim()}…`;
}

export function checkCompliance(text: string, c: ComplianceContext): ComplianceResult {
  const findings: Finding[] = [];
  for (const rule of PATTERNS[c.region]) {
    const m = new RegExp(rule.pattern.source, rule.pattern.flags.replace("g", "")).exec(text);
    if (m) findings.push({ rule: rule.id, severity: rule.severity, message: rule.message, excerpt: excerpt(text, m) });
  }

  const disclosures: string[] = [];
  if (c.region === "uk") {
    const named = c.clinicians.filter((x) => x.name.trim());
    for (const cl of named) {
      if (!cl.registration || !/^\d{4,6}$/.test(cl.registration)) {
        findings.push({ rule: "uk.gdc_number", severity: "block", message: `GDC guidance: include ${cl.name}'s GDC registration number.` });
      }
    }
    if (!c.nhsStatus) {
      findings.push({ rule: "uk.nhs_status", severity: "block", message: "State whether treatment is NHS, private or both (GDC guidance on advertising)." });
    }
    const status = c.nhsStatus === "nhs" ? "NHS" : c.nhsStatus === "private" ? "Private" : c.nhsStatus === "mixed" ? "NHS & private" : null;
    const regs = named.filter((x) => x.registration).map((x) => `${x.name} GDC ${x.registration}`);
    disclosures.push([c.practiceName, status, ...regs].filter(Boolean).join(" · "));
    if (c.isBeforeAfter || c.usesPatientImage) disclosures.push("Individual results vary. Photo shared with patient consent.");
    if (c.mentionsPrice) disclosures.push("Prices from; final cost confirmed after a clinical assessment.");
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
    findings.push({ rule: "all.identifiable_consent", severity: "block", message: "This image identifies the patient and no marketing consent is recorded in the Vault." });
  }

  return { region: c.region, passed: !findings.some((f) => f.severity === "block"), findings, disclosures: disclosures.filter(Boolean) };
}
