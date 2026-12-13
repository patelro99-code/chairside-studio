import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "./fake-db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
const { placeInCase, recomputeCase, caseGate, casesAwaitingConsent } = await import("../src/lib/cases");

const P = "11111111-1111-4111-8111-111111111111";
const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

function addJob(id: string, assetId: string, stage: string | null, capturedAt: string | null) {
  db.tables.ingestion_jobs.push({ id, asset_id: assetId, stage, captured_at: capturedAt, case_id: null });
}

beforeEach(() => {
  db = fakeDb({ clinical_cases: [], ingestion_jobs: [] });
  // Stand-in for the DB trigger: consent is derived, never trusted.
  const orig = db.from.bind(db);
  db.from = (t: string) => {
    const b = orig(t);
    if (t === "clinical_cases") {
      const ins = b.insert.bind(b);
      b.insert = (p: Record<string, unknown>) =>
        ins({ status: "collecting", consent_status: p.case_type === "team_lifestyle" ? "not_required" : "missing", before_asset_ids: [], after_asset_ids: [], other_asset_ids: [], ...p });
    }
    return b;
  };
});

describe("grouping photos into cases", () => {
  it("pairs a labelled before and after with the same case number into one case awaiting consent", async () => {
    addJob("j1", "a1", "before", day(100));
    addJob("j2", "a2", "after", day(1));
    const c1 = await placeInCase({ practiceId: P, mappingId: "m1", jobId: "j1", assetId: "a1", caseType: "bonding", caseRef: "case-12" });
    expect(c1.status).toBe("collecting");
    const c2 = await placeInCase({ practiceId: P, mappingId: "m1", jobId: "j2", assetId: "a2", caseType: "bonding", caseRef: "case-12" });
    expect(c2.id).toBe(c1.id);
    expect(c2).toMatchObject({ before_asset_ids: ["a1"], after_asset_ids: ["a2"], other_asset_ids: [], status: "needs_consent" });
    expect(db.tables.clinical_cases).toHaveLength(1);
    expect(db.tables.ingestion_jobs.every((j) => j.case_id === c1.id)).toBe(true);
  });

  it("pairs a labelled single-visit (same-day) bonding case and sends it to consent", async () => {
    addJob("j1", "s1", "before", "2026-06-10T09:05:00.000Z");
    addJob("j2", "s2", "after", "2026-06-10T15:40:00.000Z");
    await placeInCase({ practiceId: P, mappingId: "m1", jobId: "j1", assetId: "s1", caseType: "bonding", caseRef: null });
    const c = await placeInCase({ practiceId: P, mappingId: "m1", jobId: "j2", assetId: "s2", caseType: "bonding", caseRef: null });
    expect(c).toMatchObject({ before_asset_ids: ["s1"], after_asset_ids: ["s2"], status: "needs_consent" });
  });

  it("keeps different case numbers apart even in the same upload", async () => {
    addJob("j1", "a1", "before", null);
    addJob("j2", "a2", "before", null);
    const a = await placeInCase({ practiceId: P, mappingId: "m1", jobId: "j1", assetId: "a1", caseType: "bonding", caseRef: "case-1" });
    const b = await placeInCase({ practiceId: P, mappingId: "m1", jobId: "j2", assetId: "a2", caseType: "bonding", caseRef: "case-2" });
    expect(a.id).not.toBe(b.id);
  });

  it("without case numbers, one upload session of one type is one case, paired by capture time", async () => {
    addJob("j1", "a1", null, day(120));
    addJob("j2", "a2", null, day(119.99));
    addJob("j3", "a3", null, day(2));
    for (const [j, a] of [["j1", "a1"], ["j2", "a2"], ["j3", "a3"]]) await placeInCase({ practiceId: P, mappingId: "m1", jobId: j, assetId: a, caseType: "invisalign", caseRef: null });
    expect(db.tables.clinical_cases).toHaveLength(1);
    expect(db.tables.clinical_cases[0]).toMatchObject({ before_asset_ids: ["a1", "a2"], after_asset_ids: ["a3"], pairing_method: "capture_time", status: "needs_consent" });
  });

  it("lets an unclassified photo join its labelled batch, and upgrades an unclassified case", async () => {
    addJob("j1", "a1", "before", null);
    addJob("j2", "a2", "after", null);
    const first = await placeInCase({ practiceId: P, mappingId: "m1", jobId: "j1", assetId: "a1", caseType: "unclassified", caseRef: null });
    const second = await placeInCase({ practiceId: P, mappingId: "m1", jobId: "j2", assetId: "a2", caseType: "full_arch", caseRef: null });
    expect(second.id).toBe(first.id);
    expect(second.case_type).toBe("full_arch");
  });

  it("never pairs or locks team photos, and they need no consent", async () => {
    addJob("j1", "t1", "before", day(60));
    addJob("j2", "t2", "after", day(1));
    await placeInCase({ practiceId: P, mappingId: "m2", jobId: "j1", assetId: "t1", caseType: "team_lifestyle", caseRef: null });
    const c = await placeInCase({ practiceId: P, mappingId: "m2", jobId: "j2", assetId: "t2", caseType: "team_lifestyle", caseRef: null });
    expect(c).toMatchObject({ before_asset_ids: [], after_asset_ids: [], other_asset_ids: ["t1", "t2"], status: "ready" });
  });

  it("keeps a photo locked once it has been before/after evidence", async () => {
    addJob("j1", "a1", "before", null);
    addJob("j2", "a2", "after", null);
    const c = await placeInCase({ practiceId: P, mappingId: "m1", jobId: "j1", assetId: "a1", caseType: "bonding", caseRef: "case-9" });
    await placeInCase({ practiceId: P, mappingId: "m1", jobId: "j2", assetId: "a2", caseType: "bonding", caseRef: "case-9" });
    // The label on a1 is later lost (e.g. retry without hints): it must not drop out of before/after.
    db.tables.ingestion_jobs[0].stage = null;
    const again = await recomputeCase(c.id);
    expect([...again.before_asset_ids, ...again.after_asset_ids]).toContain("a1");
  });
});

describe("consent gate", () => {
  it("blocks generation until consent is recorded, then opens", async () => {
    db.tables.clinical_cases.push({ id: "c1", practice_id: P, case_type: "bonding", consent_status: "missing", status: "needs_consent", title: "Composite bonding", before_asset_ids: ["a"], after_asset_ids: ["b"], created_at: day(0) });
    expect(await caseGate("c1")).toEqual({ ok: false, reason: "Waiting for patient consent." });
    expect(await casesAwaitingConsent(P)).toEqual([{ id: "c1", title: "Composite bonding", caseType: "bonding", before: ["a"], after: ["b"], createdAt: expect.any(String) }]);
    Object.assign(db.tables.clinical_cases[0], { consent_status: "recorded", status: "ready" });
    expect(await caseGate("c1")).toEqual({ ok: true });
    expect(await casesAwaitingConsent(P)).toEqual([]);
    expect(await caseGate("nope")).toEqual({ ok: false, reason: "Case not found." });
  });
});
