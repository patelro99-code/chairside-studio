/**
 * Case classification and before/after pairing (pure; unit-tested).
 *
 * Signals, strongest first:
 *   vision   — a model looking at the (scrubbed, downsized) photo,
 *   name     — words in the file and folder name (read once at listing, never stored),
 *   folder   — what the founder said a mapped folder contains.
 * When unsure the answer is "unclassified", which the database treats as clinical (consent required).
 */

export type CaseType = "bonding" | "full_arch" | "invisalign" | "hygiene" | "team_lifestyle" | "unclassified";
export type Stage = "before" | "after" | "progress" | "other";
export type FolderPurpose = "clinical_cases" | "team_lifestyle" | "mixed";

export const CASE_TYPES: Record<CaseType, { label: string; clinical: boolean }> = {
  bonding: { label: "Composite bonding", clinical: true },
  full_arch: { label: "Full-arch implants", clinical: true },
  invisalign: { label: "Clear aligners", clinical: true },
  hygiene: { label: "Hygiene", clinical: true },
  team_lifestyle: { label: "Team & lifestyle", clinical: false },
  unclassified: { label: "Unclassified", clinical: true },
};

export interface Signal {
  caseType: CaseType;
  confidence: number;
  stage?: Stage | null;
  /** Vision only: is this a clinical (mouth/teeth) image at all? */
  clinical?: boolean | null;
}

export interface Classification {
  caseType: CaseType;
  confidence: number;
  stage: Stage | null;
  classifiedBy: "vision" | "name" | null;
  reason: string;
}

export const MIN_CONFIDENCE = 0.6;

const TYPE_PATTERNS: Array<[CaseType, RegExp, number]> = [
  ["full_arch", /full[\s_-]?arch|all[\s_-]?on[\s_-]?(?:4|four|6|six|x)\b|allon\d|\bfp[13]\b|zygo|hybrid denture|fixed (?:full )?bridge on implants/i, 0.85],
  ["invisalign", /invisalign|aligner|clear[\s_-]?align|spark aligner/i, 0.85],
  ["invisalign", /\bortho(?:dontic)?s?\b|straighten/i, 0.65],
  ["bonding", /bonding|composite|edge[\s_-]?bond|bonded veneer|composite veneer/i, 0.85],
  ["hygiene", /hygien|airflow|\bgbt\b|scale (?:and|&) polish|deep clean|perio(?:dontal)? (?:therapy|treatment)/i, 0.75],
  ["team_lifestyle", /\b(?:team|staff|reception|lifestyle|event|award|christmas|party|headshot|practice tour|charity|community)\b/i, 0.8],
];

const STAGE_PATTERNS: Array<[Stage, RegExp]> = [
  ["before", /(?:^|[\s_\-(./])(?:before|pre[\s_-]?op|pre[\s_-]?treatment|initial|baseline)(?=$|[\s_\-)./\d])/i],
  ["after", /(?:^|[\s_\-(./])(?:after|post[\s_-]?op|post[\s_-]?treatment|final|result|completed?|fit[\s_-]?day)(?=$|[\s_\-)./\d])/i],
  ["progress", /(?:^|[\s_\-(./])(?:progress|mid[\s_-]?treatment|review|week[\s_-]?\d+|stage[\s_-]?\d+)(?=$|[\s_\-)./\d])/i],
];

/** Signals from a file name and its folder path. */
export function nameSignal(fileName: string, folderName = ""): Signal {
  const text = `${folderName} ${fileName}`;
  let best: Signal = { caseType: "unclassified", confidence: 0 };
  for (const [type, re, conf] of TYPE_PATTERNS) {
    if (re.test(text) && conf > best.confidence) best = { caseType: type, confidence: conf };
  }
  // The file's own name beats its folder for stage ("Before/after.jpg" pairs exist in both).
  best.stage = stageOf(fileName) ?? stageOf(folderName);
  return best;
}

export function stageOf(text: string): Stage | null {
  for (const [stage, re] of STAGE_PATTERNS) if (re.test(text)) return stage;
  return null;
}

/** A case number written in the name ("Case 12", "pt-0042") — only the digits are kept. */
export function caseRefOf(text: string): string | null {
  const m = /\b(?:case|pt|patient)[\s_#-]*0*(\d{1,6})\b/i.exec(text);
  return m ? `case-${m[1]}` : null;
}

/** Merge vision, name and folder signals into one conservative decision. */
export function combineClassification(vision: Signal | null, name: Signal, folder: FolderPurpose = "mixed"): Classification {
  const stage = name.stage ?? vision?.stage ?? null;
  const out = (caseType: CaseType, confidence: number, classifiedBy: Classification["classifiedBy"], reason: string): Classification => ({
    caseType: confidence >= MIN_CONFIDENCE ? caseType : "unclassified",
    confidence: Math.round(Math.min(1, confidence) * 1000) / 1000,
    stage,
    classifiedBy: confidence >= MIN_CONFIDENCE ? classifiedBy : null,
    reason: confidence >= MIN_CONFIDENCE ? reason : `low confidence (${reason})`,
  });

  // Vision is sure there is no mouth in shot: team/lifestyle, unless the folder says clinical.
  if (vision && vision.clinical === false && vision.confidence >= 0.7) {
    if (folder === "clinical_cases") return out("unclassified", 0, null, "non-clinical image in a clinical folder");
    return out("team_lifestyle", vision.confidence, "vision", "no clinical content seen");
  }
  // Team folders hold team photos, unless vision clearly sees teeth.
  if (folder === "team_lifestyle" && !(vision?.clinical && vision.confidence >= 0.8)) {
    return out("team_lifestyle", Math.max(0.8, name.caseType === "team_lifestyle" ? name.confidence : 0), name.caseType === "team_lifestyle" ? "name" : null, "team folder");
  }
  // Never let a file name alone call something non-clinical inside a clinical folder.
  const nameSafe = folder === "clinical_cases" && name.caseType === "team_lifestyle" ? { ...name, caseType: "unclassified" as const, confidence: 0 } : name;

  const v = vision && vision.caseType !== "unclassified" ? vision : null;
  if (v && nameSafe.caseType === v.caseType) {
    return out(v.caseType, 1 - (1 - v.confidence) * (1 - nameSafe.confidence), "vision", "vision and name agree");
  }
  if (v && nameSafe.caseType !== "unclassified" && v.confidence >= MIN_CONFIDENCE && nameSafe.confidence >= MIN_CONFIDENCE) {
    // Two confident signals disagree: don't guess.
    return out("unclassified", 0, null, `vision says ${v.caseType}, name says ${nameSafe.caseType}`);
  }
  if (v && v.confidence >= nameSafe.confidence * 0.9) return out(v.caseType, v.confidence, "vision", "vision");
  if (nameSafe.caseType !== "unclassified") return out(nameSafe.caseType, nameSafe.confidence * 0.9, "name", "file/folder name");
  return out("unclassified", 0, null, "no signal");
}

/** Validate a vision model's JSON answer. Anything malformed → null (name signals only). */
export function parseVisionAnswer(text: string): Signal & { facesVisible: boolean | null } | null {
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  if (!json) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
  const types = Object.keys(CASE_TYPES) as CaseType[];
  const caseType = types.includes(raw.case_type as CaseType) ? (raw.case_type as CaseType) : "unclassified";
  const confidence = typeof raw.confidence === "number" && raw.confidence >= 0 && raw.confidence <= 1 ? raw.confidence : 0;
  const stages: Stage[] = ["before", "after", "progress", "other"];
  return {
    caseType,
    confidence,
    clinical: typeof raw.clinical === "boolean" ? raw.clinical : null,
    stage: stages.includes(raw.stage as Stage) ? (raw.stage as Stage) : null,
    facesVisible: typeof raw.faces_visible === "boolean" ? raw.faces_visible : null,
  };
}

export const VISION_PROMPT = `You classify one dental practice photo for a marketing pipeline. Reply with JSON only:
{"clinical": boolean, "case_type": "bonding"|"full_arch"|"invisalign"|"hygiene"|"team_lifestyle"|"unclassified", "confidence": 0-1, "stage": "before"|"after"|"progress"|"other", "faces_visible": boolean}
- clinical: true if teeth, gums or the mouth are the subject (intraoral, smile, retracted, occlusal views).
- case_type: bonding = composite bonding/edge bonding/composite veneers; full_arch = full-arch implant bridges (e.g. All-on-4); invisalign = clear aligners or aligner attachments; hygiene = scaling, staining, calculus, gum health; team_lifestyle = staff, premises, events with no clinical subject. Use "unclassified" when unsure. Never guess.
- stage: before/after/progress only when visually obvious (aligners in place = progress); otherwise "other".
- faces_visible: true if eyes or enough of a face to identify a person are visible.`;

// ---------------------------------------------------------------------------
// Pairing
// ---------------------------------------------------------------------------

/** Files from one folder arriving within this window join the same case (unless a case number says otherwise). */
export const BATCH_WINDOW_MS = 30 * 60_000;
/** Capture times this far apart are treated as treatment start vs finish. */
export const MIN_TREATMENT_SPAN_DAYS = 14;

export interface CasePhoto {
  assetId: string;
  stage: Stage | null;
  takenAt: string | null;
}

export interface Pairing {
  before: string[];
  after: string[];
  other: string[];
  method: "labels" | "capture_time" | "labels+capture_time" | "none";
}

/**
 * Decide before/after for the photos in one case. Explicit labels (name or vision) always win.
 * Unlabelled photos are split at the largest gap in capture time, but only when the case spans at
 * least MIN_TREATMENT_SPAN_DAYS — otherwise there is no honest way to tell, so they stay "other".
 */
export function assignStages(photos: CasePhoto[]): Pairing {
  const before = photos.filter((p) => p.stage === "before").map((p) => p.assetId);
  const after = photos.filter((p) => p.stage === "after").map((p) => p.assetId);
  const rest = photos.filter((p) => p.stage !== "before" && p.stage !== "after");
  const labelled = before.length + after.length > 0;

  const timed = rest.filter((p) => p.takenAt && p.stage !== "progress").sort((a, b) => Date.parse(a.takenAt!) - Date.parse(b.takenAt!));
  const untimed = rest.filter((p) => !timed.includes(p)).map((p) => p.assetId);
  let byTime = false;
  if (timed.length >= 2) {
    const t = timed.map((p) => Date.parse(p.takenAt!));
    if (t[t.length - 1] - t[0] >= MIN_TREATMENT_SPAN_DAYS * 86_400_000) {
      let gapAt = 1;
      for (let i = 1; i < t.length; i++) if (t[i] - t[i - 1] > t[gapAt] - t[gapAt - 1]) gapAt = i;
      before.push(...timed.slice(0, gapAt).map((p) => p.assetId));
      after.push(...timed.slice(gapAt).map((p) => p.assetId));
      byTime = true;
    }
  }
  const other = byTime ? untimed : [...untimed, ...timed.map((p) => p.assetId)];
  return { before, after, other, method: labelled && byTime ? "labels+capture_time" : labelled ? "labels" : byTime ? "capture_time" : "none" };
}

export interface CaseState {
  caseType: CaseType;
  before: string[];
  after: string[];
  other: string[];
  consent: "missing" | "recorded" | "not_required" | "revoked" | "expired";
  status: "collecting" | "needs_consent" | "ready" | "generating" | "generated" | "archived";
}

/** Where a case should sit now. Mirrors the database consent gate; the DB has the final say. */
export function nextCaseStatus(c: CaseState): CaseState["status"] {
  if (["generating", "generated", "archived"].includes(c.status)) return c.status;
  const clinical = CASE_TYPES[c.caseType].clinical;
  const complete = clinical ? c.before.length > 0 && c.after.length > 0 : c.before.length + c.after.length + c.other.length > 0;
  if (!complete) return "collecting";
  if (clinical && c.consent !== "recorded") return "needs_consent";
  return "ready";
}

/** App-side consent gate, used before any kit generation. */
export function canGenerate(c: Pick<CaseState, "caseType" | "consent" | "status">): { ok: true } | { ok: false; reason: string } {
  if (c.status !== "ready") return { ok: false, reason: c.status === "needs_consent" ? "Waiting for patient consent." : `Case is ${c.status.replace("_", " ")}.` };
  if (CASE_TYPES[c.caseType].clinical && c.consent !== "recorded") return { ok: false, reason: "Waiting for patient consent." };
  return { ok: true };
}
