export const EVIDENCE_LEVELS = [
  "systematic_review",
  "rct",
  "cohort",
  "case_series",
  "guideline",
  "lecture",
  "expert_opinion",
  "clinical_notes",
] as const;

export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];
