/**
 * Phase 1: treatment pages, enquiries, the stage machine, erasure and retention, tenant isolation.
 * These double as the first eval-harness probes: each one tries something the design must refuse.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asPerson, asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
const user = (sub: string): Who => ({ role: "authenticated", sub });
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
const content = JSON.stringify({ headline: "Bonding", intro: "x", sections: [], faqs: [], cta: "Ask" });
let slugN = 0;
const ALPHA = "23456789abcdefghijkmnpqrstuvwxyz";
const code = (prefix: string) => {
  let n = ++slugN;
  let out = "";
  for (let i = 0; i < 6; i++) (out += ALPHA[n % 32]), (n = Math.floor(n / 32));
  return `${prefix}${out}`;
};
const slug = () => code("pg");

const GREEN = JSON.stringify({ region: "global", rating: "green" });
const approve = (who: string, id: string) => asPerson(db, who, `select public.approve_landing_page($1)`, [id]);
async function page(practice = s.practiceA, publish = true) {
  const id = (await one<{ id: string }>(`insert into public.landing_pages (practice_id, slug, treatment, content, compliance, compliance_passed) values ($1, $2, 'bonding', $3, $4, true) returning id, slug`, [practice, slug(), content, GREEN])).id;
  if (publish) await approve(practice === s.practiceA ? s.ids.clinicianA : s.ids.ownerB, id);
  return (await one<{ id: string; slug: string }>(`select id, slug from public.landing_pages where id = $1`, [id]));
}
async function link(practice = s.practiceA) {
  return (await one<{ id: string; slug: string }>(
    `insert into public.short_links (practice_id, slug, destination, format, treatment_category, hook_angle, speaker_role) values ($1, $2, 'https://x.test/t/a', 'tv_video', 'bonding', 'nervous_patient', 'dental_nurse') returning id, slug`,
    [practice, code("kk")],
  ));
}
let idN = 0;
const newId = () => `00000000-0000-4000-9000-${(++idN).toString().padStart(12, "0")}`;
async function submit(pageSlug: string, linkSlug: string | null = null, channel = "qr") {
  const id = newId();
  await db.query(`select public.submit_enquiry($1, $2, $3, $4, null, 'morning', false, $5)`, [id, pageSlug, linkSlug, channel, "sealed-contact-ciphertext-000"]);
  return id;
}
const move = (who: string, id: string, to: string) => as(user(who), (tx) => tx.query(`select public.record_enquiry_stage($1, $2, null)`, [id, to]));
const stage = async (id: string) => (await one<{ stage: string }>(`select stage from public.enquiries where id = $1`, [id])).stage;

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  await db.query(`update public.practices set nhs_status = 'mixed', public_phone = '01234 567890' where id in ($1, $2)`, [s.practiceA, s.practiceB]);
});

describe("treatment pages", () => {
  it("need an owner or clinician, a passed check and a phone number; NHS status is asked for in the UK only", async () => {
    const id = (await one<{ id: string }>(`insert into public.landing_pages (practice_id, slug, treatment, content, compliance_passed) values ($1, 'ab23cdef', 'veneers', $2, false) returning id`, [s.practiceA, content])).id;
    await expect(approve(s.ids.clinicianA, id)).rejects.toThrow(/landing_approved_needs_pass/);
    await db.query(`update public.landing_pages set compliance_passed = true, compliance = $2 where id = $1`, [id, GREEN]);
    await expect(approve(s.ids.ownerB, id)).rejects.toThrow(/not found/i);
    await expect(approve(s.ids.marketingA, id)).rejects.toThrow(/clinician or the owner/);
    await db.query(`update public.practices set public_phone = null, nhs_status = null where id = $1`, [s.practiceA]);
    await expect(approve(s.ids.clinicianA, id)).rejects.toThrow(/phone number/);
    await db.query(`update public.practices set public_phone = '01234 567890', region = 'uk' where id = $1`, [s.practiceA]);
    await expect(approve(s.ids.clinicianA, id)).rejects.toThrow(/NHS, private or both/);
    await db.query(`update public.practices set region = 'global' where id = $1`, [s.practiceA]);
    await approve(s.ids.clinicianA, id);
    await db.query(`update public.practices set nhs_status = 'mixed' where id = $1`, [s.practiceA]);
    // Approved pages can't be edited in place.
    await expect(db.query(`update public.landing_pages set content = $2 where id = $1`, [id, JSON.stringify({ headline: "Changed", intro: "y" })])).rejects.toThrow(/return it to draft/);
    await db.query(`update public.landing_pages set status = 'draft', content = $2 where id = $1`, [id, JSON.stringify({ headline: "Changed", intro: "y" })]);
    expect(await one(`select status, approved_by from public.landing_pages where id = $1`, [id])).toEqual({ status: "draft", approved_by: null });
  });

  it("refuse testimonials in their content", async () => {
    await expect(db.query(`insert into public.landing_pages (practice_id, slug, treatment, content) values ($1, 'tt23cdef', 'bonding', '{"headline":"x","testimonials":[{"quote":"Amazing"}]}')`, [s.practiceA])).rejects.toThrow(/landing_no_testimonials/);
  });

  it("are not writable by signed-in users and not readable across practices", async () => {
    const p = await page();
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`update public.landing_pages set status = 'archived' where id = $1`, [p.id]))).rejects.toThrow(/permission/);
    const seen = await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.landing_pages where id = $1`, [p.id]));
    expect(seen.rows).toHaveLength(0);
  });
});

describe("enquiry submission", () => {
  it("only through an approved page, copying the link's tags, with contact sealed apart", async () => {
    const p = await page();
    const l = await link();
    const id = await submit(p.slug, l.slug, "qr");
    expect(await one(`select channel, format, hook_angle, speaker_role, treatment_interest, stage from public.enquiries where id = $1`, [id])).toEqual({
      channel: "qr", format: "tv_video", hook_angle: "nervous_patient", speaker_role: "dental_nurse", treatment_interest: "bonding", stage: "new",
    });
    expect(await one(`select count(*)::int as n from public.enquiry_contacts where enquiry_id = $1`, [id])).toEqual({ n: 1 });
    const draft = await page(s.practiceA, false);
    await expect(submit(draft.slug)).rejects.toThrow(/not available/);
  });

  it("ignores a link from another practice (no cross-tenant attribution)", async () => {
    const p = await page();
    const foreign = await link(s.practiceB);
    const id = await submit(p.slug, foreign.slug, "qr");
    expect(await one(`select channel, short_link_id from public.enquiries where id = $1`, [id])).toEqual({ channel: "direct", short_link_id: null });
  });

  it("is a service-only call; nobody signed in or anonymous can submit or read contacts", async () => {
    const p = await page();
    await expect(as({ role: "anon" }, (tx) => tx.query(`select public.submit_enquiry(gen_random_uuid(), $1, null, 'qr', null, 'any', false, 'sealed-contact-ciphertext-000')`, [p.slug]))).rejects.toThrow(/permission/);
    const id = await submit(p.slug);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select sealed from public.enquiry_contacts where enquiry_id = $1`, [id]))).rejects.toThrow(/permission/);
    const other = await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.enquiries where id = $1`, [id]));
    expect(other.rows).toHaveLength(0);
  });
});

describe("stage machine", () => {
  it("allows forward jumps from the weekly check-in, never backward", async () => {
    const id = await submit((await page()).slug);
    await move(s.ids.marketingA, id, "consult_booked");
    await expect(move(s.ids.marketingA, id, "contacted")).rejects.toThrow(/cannot move from consult_booked to contacted/);
    await move(s.ids.marketingA, id, "treatment_started");
    expect(await stage(id)).toBe("treatment_started");
    await expect(move(s.ids.marketingA, id, "not_proceeding")).rejects.toThrow(/cannot move/);
    const log = await db.query<{ from_stage: string | null; to_stage: string }>(`select from_stage, to_stage from public.enquiry_events where enquiry_id = $1 order by id`, [id]);
    expect(log.rows).toEqual([{ from_stage: null, to_stage: "new" }, { from_stage: "new", to_stage: "consult_booked" }, { from_stage: "consult_booked", to_stage: "treatment_started" }]);
  });

  it("a missed consultation can be rebooked", async () => {
    const id = await submit((await page()).slug);
    await move(s.ids.clinicianA, id, "consult_booked");
    await move(s.ids.clinicianA, id, "no_show");
    await move(s.ids.clinicianA, id, "consult_booked");
    expect(await stage(id)).toBe("consult_booked");
  });

  it("refuses other practices, direct edits and history rewrites", async () => {
    const id = await submit((await page()).slug);
    await expect(move(s.ids.ownerB, id, "contacted")).rejects.toThrow(/can't update this enquiry/);
    await expect(db.query(`update public.enquiries set stage = 'treatment_started' where id = $1`, [id])).rejects.toThrow(/only through its history/);
    await expect(db.query(`update public.enquiry_events set to_stage = 'treatment_started' where enquiry_id = $1`, [id])).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.enquiry_events where enquiry_id = $1`, [id])).rejects.toThrow(/append-only/);
    await expect(move(s.ids.ownerA, id, "new")).rejects.toThrow(/created only once/);
  });
});

describe("erasure and retention", () => {
  it("erasure wipes the contact, keeps the stage for counts, and cannot be undone", async () => {
    const id = await submit((await page()).slug);
    await move(s.ids.ownerA, id, "consult_booked");
    await move(s.ids.ownerA, id, "erased");
    expect(await one(`select stage, erase_reason, erased_at is not null as gone from public.enquiries where id = $1`, [id])).toEqual({ stage: "consult_booked", erase_reason: "practice", gone: true });
    expect(await one(`select count(*)::int as n from public.enquiry_contacts where enquiry_id = $1`, [id])).toEqual({ n: 0 });
    await expect(move(s.ids.ownerA, id, "treatment_started")).rejects.toThrow(/erased/);
    await expect(move(s.ids.ownerA, id, "erased")).rejects.toThrow(/erased/);
  });

  it("sweeps closed enquiries after 60 days and open ones after 180", async () => {
    const p = await page();
    const closed = await submit(p.slug);
    const open = await submit(p.slug);
    const fresh = await submit(p.slug);
    await move(s.ids.ownerA, closed, "not_proceeding");
    // Age them (the guard allows last_event_at, which isn't a stage change).
    await db.query(`update public.enquiries set last_event_at = now() - interval '61 days' where id = $1`, [closed]);
    await db.query(`update public.enquiries set last_event_at = now() - interval '181 days' where id = $1`, [open]);
    await db.query(`update public.enquiries set last_event_at = now() - interval '100 days' where id = $1`, [fresh]);
    const n = (await one<{ n: number }>(`select public.sweep_enquiry_retention() as n`)).n;
    expect(n).toBeGreaterThanOrEqual(2);
    expect(await one(`select erase_reason from public.enquiries where id = $1`, [closed])).toEqual({ erase_reason: "retention" });
    expect(await one(`select erase_reason from public.enquiries where id = $1`, [open])).toEqual({ erase_reason: "retention" });
    expect(await one(`select erased_at from public.enquiries where id = $1`, [fresh])).toEqual({ erased_at: null });
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select public.sweep_enquiry_retention()`))).rejects.toThrow(/permission/);
  });
});

describe("value summaries and treatment values", () => {
  it("only the owner sees and sets treatment values; others get counts without the estimate", async () => {
    await as(user(s.ids.ownerA), (tx) => tx.query(`insert into public.treatment_values (practice_id, treatment, typical_value_pence) values ($1, 'bonding', 150000) on conflict (practice_id, treatment) do update set typical_value_pence = excluded.typical_value_pence`, [s.practiceA]));
    await expect(as(user(s.ids.marketingA), (tx) => tx.query(`insert into public.treatment_values (practice_id, treatment, typical_value_pence) values ($1, 'veneers', 1)`, [s.practiceA]))).rejects.toThrow(/row-level security/);
    const owner = await as(user(s.ids.ownerA), (tx) => tx.query<{ enquiries: number; pipeline_pence: string | null }>(`select sum(enquiries)::int as enquiries, sum(pipeline_pence)::text as pipeline_pence from public.value_summaries where practice_id = $1`, [s.practiceA]));
    expect(owner.rows[0].enquiries).toBeGreaterThan(0);
    expect(Number(owner.rows[0].pipeline_pence)).toBeGreaterThan(0);
    const mkt = await as(user(s.ids.marketingA), (tx) => tx.query<{ enquiries: number; pipeline_pence: string | null }>(`select sum(enquiries)::int as enquiries, sum(pipeline_pence)::text as pipeline_pence from public.value_summaries where practice_id = $1`, [s.practiceA]));
    expect(mkt.rows[0].enquiries).toBe(owner.rows[0].enquiries);
    expect(mkt.rows[0].pipeline_pence).toBeNull();
    const other = await as(user(s.ids.ownerB), (tx) => tx.query(`select * from public.value_summaries where practice_id = $1`, [s.practiceA]));
    expect(other.rows).toHaveLength(0);
  });
});
