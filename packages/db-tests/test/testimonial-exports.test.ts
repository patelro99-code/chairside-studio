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
const record = (who: string, caseId: string, channel = "social", genuine = true) =>
  as(user(who), async (tx) => (await tx.query<{ id: string }>(`select public.record_testimonial_export($1, $2, 'portrait', 24.5, $3, $4) as id`, [caseId, channel, SHA, genuine])).rows[0].id);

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
