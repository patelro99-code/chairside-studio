import "server-only";
import { assignStages, BATCH_WINDOW_MS, canGenerate, CASE_TYPES, nextCaseStatus, type CasePhoto, type CaseType, type Stage } from "@chairside/content";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Grouping photos into clinical cases and pairing before/after. The database enforces the consent
 * gate and the clinical photo lock (before/after arrays lock their photos); this module decides
 * which case a photo belongs to and which side of the pair it is on.
 */

export interface CaseRow {
  id: string;
  practice_id: string;
  case_type: CaseType;
  status: "collecting" | "needs_consent" | "ready" | "generating" | "generated" | "archived";
  consent_status: "missing" | "recorded" | "not_required" | "revoked" | "expired";
  before_asset_ids: string[];
  after_asset_ids: string[];
  other_asset_ids: string[];
}

const CASE_COLUMNS = "id, practice_id, case_type, status, consent_status, before_asset_ids, after_asset_ids, other_asset_ids";

/**
 * Same folder + same case number → same case. Without a number: same folder + same type within
 * a 30-minute arrival window (one upload session = one case). Unclassified photos join whatever
 * case their batch is building, so a vague "IMG_1234" lands next to its labelled siblings.
 */
export async function placeInCase(p: { practiceId: string; mappingId: string | null; jobId: string; assetId: string; caseType: CaseType; caseRef: string | null }): Promise<CaseRow> {
  const db = createAdminClient();
  const scope = p.mappingId ?? "upload";
  let found: CaseRow | null = null;
  if (p.caseRef) {
    const { data } = await db.from("clinical_cases").select(CASE_COLUMNS).eq("practice_id", p.practiceId).eq("pairing_key", `${scope}:${p.caseRef}`).neq("status", "archived").maybeSingle();
    found = data as CaseRow | null;
  } else {
    const since = new Date(Date.now() - BATCH_WINDOW_MS).toISOString();
    const { data } = await db
      .from("clinical_cases")
      .select(`${CASE_COLUMNS}, pairing_key, last_photo_at`)
      .eq("practice_id", p.practiceId)
      .like("pairing_key", `${scope}:batch:%`)
      .in("status", ["collecting", "needs_consent", "ready"])
      .gte("last_photo_at", since)
      .order("last_photo_at", { ascending: false })
      .limit(5);
    const rows = (data ?? []) as CaseRow[];
    found = rows.find((c) => c.case_type === p.caseType) ?? (p.caseType === "unclassified" ? (rows.find((c) => CASE_TYPES[c.case_type].clinical) ?? null) : rows.find((c) => c.case_type === "unclassified" && CASE_TYPES[p.caseType].clinical) ?? null) ?? null;
  }
  const now = new Date().toISOString();
  if (!found) {
    const { data, error } = await db
      .from("clinical_cases")
      .insert({
        practice_id: p.practiceId,
        mapping_id: p.mappingId,
        case_type: p.caseType,
        case_ref: p.caseRef,
        pairing_key: p.caseRef ? `${scope}:${p.caseRef}` : `${scope}:batch:${Date.now()}`,
        other_asset_ids: [p.assetId],
        title: CASE_TYPES[p.caseType].label,
        last_photo_at: now,
      })
      .select(CASE_COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    found = data as CaseRow;
  } else {
    const upgrade = found.case_type === "unclassified" && p.caseType !== "unclassified" ? { case_type: p.caseType, title: CASE_TYPES[p.caseType].label } : {};
    const others = found.other_asset_ids.includes(p.assetId) ? found.other_asset_ids : [...found.other_asset_ids, p.assetId];
    await db.from("clinical_cases").update({ other_asset_ids: others, last_photo_at: now, ...upgrade }).eq("id", found.id);
  }
  await db.from("ingestion_jobs").update({ case_id: found.id }).eq("id", p.jobId);
  return recomputeCase(found.id);
}

/** Re-derive before/after from every photo in the case, then move it to its next status. */
export async function recomputeCase(caseId: string): Promise<CaseRow> {
  const db = createAdminClient();
  const { data: c } = await db.from("clinical_cases").select(CASE_COLUMNS).eq("id", caseId).single();
  const row = c as CaseRow;
  const { data: jobs } = await db.from("ingestion_jobs").select("asset_id, stage, captured_at").eq("case_id", caseId).not("asset_id", "is", null);
  const members = new Set([...row.before_asset_ids, ...row.after_asset_ids, ...row.other_asset_ids]);
  const photos: CasePhoto[] = [...members].map((id) => {
    const j = (jobs ?? []).find((x) => x.asset_id === id);
    return { assetId: id, stage: (j?.stage as Stage | null) ?? null, takenAt: j?.captured_at ?? null };
  });
  const clinical = CASE_TYPES[row.case_type].clinical;
  // Team/lifestyle photos are never "evidence", so they are never paired or locked.
  const pairing = clinical ? assignStages(photos) : { before: [], after: [], other: photos.map((p) => p.assetId), method: "none" as const };
  // Once a photo has been used as before/after it stays locked, even if regrouped.
  const before = [...new Set([...row.before_asset_ids.filter((id) => !pairing.after.includes(id)), ...pairing.before])];
  const after = [...new Set([...row.after_asset_ids.filter((id) => !before.includes(id)), ...pairing.after])];
  const other = pairing.other.filter((id) => !before.includes(id) && !after.includes(id));
  const status = nextCaseStatus({ caseType: row.case_type, before, after, other, consent: row.consent_status, status: row.status });
  const { data: updated, error } = await db
    .from("clinical_cases")
    .update({ before_asset_ids: before, after_asset_ids: after, other_asset_ids: other, pairing_method: pairing.method, status })
    .eq("id", caseId)
    .select(CASE_COLUMNS)
    .single();
  if (error) throw new Error(error.message);
  return updated as CaseRow;
}

/** App-side consent gate, checked before any content is generated from a case. */
export async function caseGate(caseId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { data } = await createAdminClient().from("clinical_cases").select("case_type, consent_status, status").eq("id", caseId).maybeSingle();
  if (!data) return { ok: false, reason: "Case not found." };
  return canGenerate({ caseType: data.case_type as CaseType, consent: data.consent_status, status: data.status });
}

export interface ConsentQueueItem {
  id: string;
  title: string;
  caseType: CaseType;
  before: string[];
  after: string[];
  createdAt: string;
}

export async function casesAwaitingConsent(practiceId: string): Promise<ConsentQueueItem[]> {
  const { data } = await createAdminClient()
    .from("clinical_cases")
    .select("id, title, case_type, before_asset_ids, after_asset_ids, created_at")
    .eq("practice_id", practiceId)
    .eq("status", "needs_consent")
    .order("created_at", { ascending: false })
    .limit(20);
  return (data ?? []).map((c) => ({ id: c.id, title: c.title ?? CASE_TYPES[c.case_type as CaseType].label, caseType: c.case_type as CaseType, before: c.before_asset_ids, after: c.after_asset_ids, createdAt: c.created_at }));
}
