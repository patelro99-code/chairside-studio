/**
 * Labels and disclaimers on designs and videos are the practice's choice. Each line is a switch;
 * with every switch off, nothing is added. The practice can also add its own line.
 */

export interface LabelSettings {
  /** Practice name, NHS/private status (UK) and registration numbers of named clinicians. */
  practiceDetails: boolean;
  /** "Individual results vary." on designs showing patient photos or before/after. */
  resultsVary: boolean;
  /** "Shared with the patient's consent." on designs with patient photos. */
  consentNote: boolean;
  /** "Prices from; final cost confirmed after assessment." when a price is mentioned. */
  priceNote: boolean;
  /** "Images are illustrative." on designs using library or AI images. */
  illustrative: boolean;
  /** "Made with AI." on anything written, drawn, voiced or filmed by AI. */
  madeWithAi: boolean;
  /** The practice's own line, shown on everything. */
  custom: string | null;
}

export const DEFAULT_LABELS: LabelSettings = {
  practiceDetails: true,
  resultsVary: false,
  consentNote: false,
  priceNote: false,
  illustrative: false,
  madeWithAi: false,
  custom: null,
};

export interface LabelFacts {
  practiceName: string;
  region: string;
  nhsStatus: "nhs" | "mixed" | "private" | null;
  registrations: Array<{ name: string; registration: string | null }>;
  patientImage: boolean;
  beforeAfter: boolean;
  price: boolean;
  illustrative: boolean;
  aiMade: boolean;
}

export const LABEL_TEXT = {
  resultsVary: "Individual results vary.",
  consentNote: "Shared with the patient's consent.",
  priceNote: "Prices from; final cost confirmed after assessment.",
  illustrative: "Images are illustrative.",
  madeWithAi: "Made with AI.",
} as const;

export function cleanLabels(raw: unknown): LabelSettings {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const b = (k: keyof LabelSettings) => (typeof r[k] === "boolean" ? (r[k] as boolean) : (DEFAULT_LABELS[k] as boolean));
  const custom = typeof r.custom === "string" ? r.custom.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 160) : "";
  return {
    practiceDetails: b("practiceDetails"),
    resultsVary: b("resultsVary"),
    consentNote: b("consentNote"),
    priceNote: b("priceNote"),
    illustrative: b("illustrative"),
    madeWithAi: b("madeWithAi"),
    custom: custom || null,
  };
}

/** The lines to show, in order. Empty when the practice has switched everything off. */
export function composeLabels(s: LabelSettings, f: LabelFacts): string[] {
  const out: string[] = [];
  if (s.practiceDetails) {
    const status = f.region === "uk" ? (f.nhsStatus === "nhs" ? "NHS" : f.nhsStatus === "private" ? "Private" : f.nhsStatus === "mixed" ? "NHS & private" : null) : null;
    const reg = f.region === "uk" ? "GDC" : "Reg.";
    const regs = f.registrations.filter((r) => r.registration).map((r) => `${r.name} ${reg} ${r.registration}`);
    out.push([f.practiceName, status, ...regs].filter(Boolean).join(" · "));
  }
  const notes: string[] = [];
  if (s.resultsVary && (f.patientImage || f.beforeAfter)) notes.push(LABEL_TEXT.resultsVary);
  if (s.consentNote && f.patientImage) notes.push(LABEL_TEXT.consentNote);
  if (s.priceNote && f.price) notes.push(LABEL_TEXT.priceNote);
  if (s.illustrative && f.illustrative) notes.push(LABEL_TEXT.illustrative);
  if (s.madeWithAi && f.aiMade) notes.push(LABEL_TEXT.madeWithAi);
  if (s.custom) notes.push(s.custom);
  if (notes.length) out.push(notes.join(" "));
  return out;
}
