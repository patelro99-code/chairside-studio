/** Testimonial video exports: consent-gated (full face + channel), owner/clinician only, append-only evidence. */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
const user = (sub: string): Who => ({ role: "authenticated", sub });
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
const SHA = "a".repeat(64);

async function newCase(type = "bonding", practice?: string) {
  return (await one<{ id: string }>(`insert into public.clinical_cases (practice_id, case_type, status) values ($1, $2, 'collecting') returning id`, [practice ?? s.practiceA, type])).id;
}
const grant = (caseId: string, channels: string, fullFace: boolean) =>
  as(user(s.ids.clinicianA), (tx) => tx.query(`select public.record_case_consent($1, $2::text[], $3, current_date, null, null, 'v1', $4)`, [caseId, channels, fullFace, !fullFace]));
const check = (who: string, caseId: string, channel: string) =>
  as(user(who), async (tx) => (await tx.query<{ r: string | null }>(`select public.testimonial_check($1, $2) as r`, [caseId, channel])).rows[0].r);
const record = (who: string, caseId: string | null, channel = "social", genuine = true, subject = "patient", practice?: string) =>
  as(user(who), async (tx) => (await tx.query<{ id: string }>(`select public.record_testimonial_export($1, $2, $3, $4, 'portrait', 24.5, $5, $6) as id`, [practice ?? s.practiceA, subject, caseId, channel, SHA, genuine])).rows[0].id);

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
});

describe("testimonial exports", () => {
  it("needs consent that is active, includes the face, and covers the channel", async () => {
    const c = await newCase();
    expect(await check(s.ids.clinicianA, c, "social")).toMatch(/Record this patient's consent/);
    await grant(c, "{social}", false);
    expect(await check(s.ids.clinicianA, c, "social")).toMatch(/doesn't cover showing their face/);
    await grant(c, "{social}", true);
    expect(await check(s.ids.clinicianA, c, "social")).toBeNull();
    expect(await check(s.ids.clinicianA, c, "in_practice")).toMatch(/doesn't cover this channel/);
    await as(user(s.ids.clinicianA), (tx) => tx.query(`select public.revoke_case_consent($1, null)`, [c]));
    expect(await check(s.ids.clinicianA, c, "social")).toMatch(/withdrawn/);
    await expect(record(s.ids.clinicianA, c)).rejects.toThrow(/withdrawn/);
  });

  it("refuses team albums, other practices, marketing exporters and unattested videos", async () => {
    const team = await newCase("team_lifestyle");
    expect(await check(s.ids.ownerA, team, "social")).toMatch(/patient case/);
    const c = await newCase();
    await grant(c, "{social,in_practice}", true);
    expect(await check(s.ids.ownerB, c, "social")).toMatch(/Choose the patient/);
    await expect(record(s.ids.ownerB, c)).rejects.toThrow(/owner or a clinician/);
    expect(await check(s.ids.marketingA, c, "social")).toBeNull();
    await expect(record(s.ids.marketingA, c)).rejects.toThrow(/owner or a clinician/);
    await expect(record(s.ids.clinicianA, c, "social", false)).rejects.toThrow(/genuine/);
  });

  it("records the evidence with the consent hash, readable by members only, and never changes", async () => {
    const c = await newCase();
    await grant(c, "{social,in_practice}", true);
    const id = await record(s.ids.ownerA, c, "in_practice");
    const row = await one<{ consent_hash: string | null; actor: string; channel: string }>(`select consent_hash, actor, channel from public.testimonial_exports where id = $1`, [id]);
    expect(row).toMatchObject({ actor: s.ids.ownerA, channel: "in_practice" });
    expect(row.consent_hash).toMatch(/^[0-9a-f]{64}$/);
    const seenBy = async (who: string) => as(user(who), async (tx) => (await tx.query(`select 1 from public.testimonial_exports where id = $1`, [id])).rows.length);
    expect(await seenBy(s.ids.marketingA)).toBe(1);
    expect(await seenBy(s.ids.ownerB)).toBe(0);
    await expect(db.query(`update public.testimonial_exports set seconds = 1 where id = $1`, [id])).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.testimonial_exports where id = $1`, [id])).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.testimonial_exports`)).rejects.toThrow(/append-only/);
    expect((await one<{ n: number }>(`select count(*)::int as n from audit.log where table_name like '%testimonial_exports'`)).n).toBeGreaterThan(0);
  });
});

describe("quick testimonials (no separate 'add patient' step)", () => {
  const quick = (who: string, name: string, channels = "{social}", practice?: string) =>
    as(user(who), async (tx) => (await tx.query<{ id: string }>(`select public.quick_testimonial_consent($1, $2, 'Invisalign', $3::text[], current_date) as id`, [practice ?? s.practiceA, name, channels])).rows[0].id);

  it("creates the case and full-face consent in one step, then exports", async () => {
    const caseId = await quick(s.ids.clinicianA, "Sarah");
    const c = await one<{ title: string; is_clinical: boolean }>(`select title, is_clinical from public.clinical_cases where id = $1`, [caseId]);
    expect(c).toMatchObject({ title: "Testimonial: Sarah · Invisalign", is_clinical: true });
    expect(await check(s.ids.clinicianA, caseId, "social")).toBeNull();
    expect(await check(s.ids.clinicianA, caseId, "in_practice")).toMatch(/channel/);
    expect(await record(s.ids.ownerA, caseId)).toMatch(/[0-9a-f-]{36}/);
  });

  it("only owners and clinicians of that practice can record it, and a name is required", async () => {
    await expect(quick(s.ids.marketingA, "Ann")).rejects.toThrow(/owner or a clinician/);
    await expect(quick(s.ids.ownerB, "Ann")).rejects.toThrow(/owner or a clinician/);
    await expect(quick(s.ids.clinicianA, "  ")).rejects.toThrow(/first name/);
  });

  it("team and nobody videos need no case, any member can export, but still attest", async () => {
    const id = await record(s.ids.marketingA, null, "social", true, "team");
    expect((await one<{ subject: string; case_id: string | null }>(`select subject, case_id from public.testimonial_exports where id = $1`, [id]))).toMatchObject({ subject: "team", case_id: null });
    await expect(record(s.ids.marketingA, null, "social", false, "team")).rejects.toThrow(/everyone shown agreed/);
    await expect(record(s.ids.marketingA, null, "social", false, "nobody")).rejects.toThrow(/nobody can be identified/);
    await expect(record(s.ids.ownerB, null, "social", true, "team")).rejects.toThrow(/members of this practice/);
    await expect(record(s.ids.marketingA, null, "social", true, "patient")).rejects.toThrow(/Choose the patient/);
  });

  it("a patient case from another practice can't be exported under this one", async () => {
    const c = await newCase();
    await grant(c, "{social}", true);
    await expect(record(s.ids.ownerB, c, "social", true, "patient", s.practiceB)).rejects.toThrow(/Choose the patient/);
  });
});

describe("illustrative library images", () => {
  const add = (source: string, illustrative: boolean) =>
    db.query<{ id: string }>(`insert into public.media_assets (practice_id, source, original_path, status, sha256, illustrative, anonymisation_status) values ($1, $2, 'x', 'ready', md5(random()::text) || md5(random()::text), $3, 'confirmed') returning id`, [s.practiceA, source, illustrative]);

  it("library and AI sources are always illustrative and never clinical", async () => {
    const lib = (await add("arc_library", true)).rows[0].id;
    expect(lib).toBeTruthy();
    await expect(add("ai_generated", false)).rejects.toThrow(/illustrative_is_library/);
    await expect(add("upload", true)).rejects.toThrow(/illustrative_is_library/);
    await expect(db.query(`update public.media_assets set clinical_lock = true where id = $1`, [lib])).rejects.toThrow(/illustrative_not_clinical/);
  });

  it("can't be filed into a patient case (so never a before/after)", async () => {
    const lib = (await add("ai_generated", true)).rows[0].id;
    await expect(db.query(`insert into public.clinical_cases (practice_id, case_type, before_asset_ids) values ($1, 'bonding', $2)`, [s.practiceA, [lib]])).rejects.toThrow(/illustrations/);
    const c = await newCase();
    await expect(db.query(`update public.clinical_cases set after_asset_ids = $2 where id = $1`, [c, [lib]])).rejects.toThrow(/illustrations/);
  });
});
