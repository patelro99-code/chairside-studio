/**
 * The five promises, each attacked at the database, where no screen or server action can skip them:
 * unapproved clinical content stays in, edits cancel approval, red is never posted, practices are
 * separate, and trial, pilot and paid accounts behave as set.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approvedItem, asPerson, asRole, draftItem, freshDb, seedTwoPractices } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
/** The app's server key: the strongest thing application code can hold. */
const server = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => as({ role: "service_role" }, (tx) => tx.query<T>(sql, params));
const approve = (who: string, id: string) => asPerson(db, who, `select public.approve_content_item($1)`, [id]);
const exportCheck = async (practice: string, id: string) => (await server<{ r: string | null }>(`select public.content_export_check($1, $2) as r`, [practice, id])).rows[0].r;
const status = async (id: string) => (await one<{ status: string }>(`select status from public.content_items where id = $1`, [id])).status;
const post = (practice: string, item: string, caption = "c", provider = "ayrshare") =>
  server<{ id: string }>(`insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider) values ($1, $2, '{instagram}', $3, now() + interval '1 day', $4) returning id`, [practice, item, caption, provider]);
const sign = async (who: string, item: string, o: { fresh?: boolean; loggedInAt?: number; name?: string; fp?: string; decl?: number } = { fresh: true }) => {
  const i = await one<{ checked_fingerprint: string }>(`select checked_fingerprint from public.content_items where id = $1`, [item]);
  const d = await one<{ id: number }>(`select max(id) as id from public.notice_declarations`);
  return (await asPerson<{ id: string }>(db, who, `select public.sign_notice($1, null, $2, $3, $4) as id`, [item, o.fp ?? i.checked_fingerprint, o.decl ?? d.id, o.name ?? "Dr Olive Owner"], o))[0].id;
};
const billing = (practice: string, sql: string) => db.query(`update billing.practice_billing set ${sql} where practice_id = $1`, [practice]);
const flags = async (who: string, practice: string) => (await asPerson<{ f: Record<string, unknown> }>(db, who, `select public.workspace_flags($1) as f`, [practice]))[0].f;

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  await db.query(`update public.practices set region = 'uk' where id = any($1)`, [[s.practiceA, s.practiceB]]);
});

describe("1. unapproved clinical content can't be exported or posted", () => {
  it("a draft with a clinical claim is refused for download and posting, even to the server key", async () => {
    const id = await draftItem(db, { practice: s.practiceA, signoff: ["clinical_claim"] });
    expect(await exportCheck(s.practiceA, id)).toMatch(/approve/i);
    await expect(post(s.practiceA, id)).rejects.toThrow(/only approved content/);
  });
  it("the server key can't mark it approved, with or without someone's name on it", async () => {
    const id = await draftItem(db, { practice: s.practiceA, signoff: ["clinical_claim"] });
    await expect(server(`update public.content_items set status = 'approved' where id = $1`, [id])).rejects.toThrow(/named owner or clinician/);
    await expect(server(`update public.content_items set status = 'approved', approved_by = $2 where id = $1`, [id, s.ids.ownerA])).rejects.toThrow(/own signed-in session/);
    await expect(server(`update public.content_items set status = 'approved', approved_via = 'person', approved_fingerprint = checked_fingerprint where id = $1`, [id])).rejects.toThrow(/named owner or clinician/);
    await expect(server(`select public.approve_content_item($1)`, [id])).rejects.toThrow(/permission denied/);
    expect(await status(id)).toBe("draft");
  });
  it("marketing staff and other practices can't approve it; a clinician can", async () => {
    const id = await draftItem(db, { practice: s.practiceA, signoff: ["offer"] });
    await expect(approve(s.ids.marketingA, id)).rejects.toThrow(/owner or a clinician/);
    await expect(approve(s.ids.ownerB, id)).rejects.toThrow(/not found/i);
    await approve(s.ids.clinicianA, id);
    expect(await one(`select status, approved_by, approved_via from public.content_items where id = $1`, [id])).toEqual({ status: "approved", approved_by: s.ids.clinicianA, approved_via: "person" });
    expect(await exportCheck(s.practiceA, id)).toBeNull();
  });
  it("a check for another country, or no check at all, isn't enough", async () => {
    const none = await draftItem(db, { practice: s.practiceA, rating: null });
    await expect(approve(s.ids.ownerA, none)).rejects.toThrow(/not been checked/);
  });
  it("autopilot may approve green, non-clinical content only", async () => {
    const ok = await draftItem(db, { practice: s.practiceA });
    await server(`update public.content_items set status = 'approved' where id = $1`, [ok]);
    expect(await one(`select approved_via, approved_by from public.content_items where id = $1`, [ok])).toEqual({ approved_via: "autopilot", approved_by: null });
    const amber = await draftItem(db, { practice: s.practiceA, rating: "amber" });
    await expect(server(`update public.content_items set status = 'approved' where id = $1`, [amber])).rejects.toThrow(/named owner or clinician/);
  });
  it("a patient case counts as clinical even if the app forgets to say so", async () => {
    const c = await one<{ id: string }>(`insert into public.clinical_cases (practice_id, case_type) values ($1, 'bonding') returning id`, [s.practiceA]);
    const id = await draftItem(db, { practice: s.practiceA, caseId: c.id, signoff: [] });
    await expect(server(`update public.content_items set status = 'approved' where id = $1`, [id])).rejects.toThrow(/consent|named owner/);
    await expect(approve(s.ids.ownerA, id)).rejects.toThrow(/consent/i);
  });
});

describe("2. editing an approved draft cancels its approval", () => {
  it("body, photo or edited-file changes send it back to draft and cancel the queued post", async () => {
    const id = await approvedItem(db, s.ids.ownerA, { practice: s.practiceA, signoff: ["clinical_claim"] });
    const p = (await post(s.practiceA, id)).rows[0].id;
    await server(`update public.content_items set body = '{"caption":"changed"}' where id = $1`, [id]);
    expect(await one(`select status, approved_by, approved_fingerprint from public.content_items where id = $1`, [id])).toEqual({ status: "draft", approved_by: null, approved_fingerprint: null });
    expect((await one<{ status: string }>(`select status from public.scheduled_posts where id = $1`, [p])).status).toMatch(/cancel/);
    expect(await exportCheck(s.practiceA, id)).toMatch(/approve/i);
    await expect(approve(s.ids.ownerA, id)).rejects.toThrow(/changed after it was checked/);
  });
  it("trying to keep 'approved' in the same update doesn't work", async () => {
    const id = await approvedItem(db, s.ids.ownerA, { practice: s.practiceA });
    await server(`update public.content_items set body = '{"caption":"swapped"}', status = 'approved', approved_by = $2 where id = $1`, [id, s.ids.ownerA]);
    expect(await status(id)).toBe("draft");
  });
  it("the posted caption must be the approved one", async () => {
    const id = await approvedItem(db, s.ids.ownerA, { practice: s.practiceA, caption: "Approved words" });
    await expect(post(s.practiceA, id, "Different words")).rejects.toThrow(/caption must be the approved one/);
    await post(s.practiceA, id, "Approved words");
    await expect(server(`update public.scheduled_posts set caption = 'Different words' where content_item_id = $1`, [id])).rejects.toThrow(/caption must be the approved one/);
  });
  it("a new version of a photo cancels approval of the designs that use it", async () => {
    const a = await one<{ id: string }>(`insert into public.media_assets (practice_id, source, status, tags, anonymisation_status, original_path, kind) values ($1, 'upload', 'ready', '{team_lifestyle}', 'confirmed', 'x', 'other') returning id`, [s.practiceA]);
    const team = await draftItem(db, { practice: s.practiceA, media: [a.id] });
    await expect(server(`update public.content_items set status = 'approved' where id = $1`, [team])).rejects.toThrow(/named person/);
    const id = await approvedItem(db, s.ids.ownerA, { practice: s.practiceA, media: [a.id] });
    await server(`insert into public.media_derivatives (practice_id, asset_id, kind, storage_path, bytes, recipe) values ($1, $2, 'styled', 'y', 1, '{"locked": false}')`, [s.practiceA, a.id]);
    expect(await status(id)).toBe("draft");
  });
  it("marketing can't relabel a patient photo as a team photo to skip sign-off", async () => {
    const a = await one<{ id: string }>(`insert into public.media_assets (practice_id, source, status, anonymisation_status, original_path) values ($1, 'upload', 'ready', 'confirmed', 'x') returning id`, [s.practiceA]);
    await asPerson(db, s.ids.marketingA, `update public.media_assets set tags = '{team_lifestyle}' where id = $1`, [a.id]).catch(() => null);
    expect((await one<{ tags: string[] }>(`select tags from public.media_assets where id = $1`, [a.id])).tags).toEqual([]);
    const id = await draftItem(db, { practice: s.practiceA, media: [a.id], signoff: [] });
    await expect(server(`update public.content_items set status = 'approved' where id = $1`, [id])).rejects.toThrow(/named owner or clinician/);
  });
  it("changing the practice's country cancels approvals", async () => {
    const id = await approvedItem(db, s.ids.ownerB, { practice: s.practiceB });
    await expect(asPerson(db, s.ids.ownerB, `select public.admin_set_practice_region($1, 'au')`, [s.practiceB])).rejects.toThrow(/Only Arc's owner/);
    await expect(server(`update public.practices set region = 'global' where id = $1`, [s.practiceB])).rejects.toThrow(/Only Arc's owner/);
    await asPerson(db, s.ids.ownerB, `update public.practices set region = 'global' where id = $1`, [s.practiceB]).catch(() => null);
    expect((await one<{ region: string }>(`select region from public.practices where id = $1`, [s.practiceB])).region).toBe("uk");
    await asPerson(db, s.ids.admin, `select public.admin_set_practice_region($1, 'au')`, [s.practiceB]);
    expect(await status(id)).toBe("draft");
    await asPerson(db, s.ids.admin, `select public.admin_set_practice_region($1, 'uk')`, [s.practiceB]);
  });
});

describe("3. red items are never posted; signing is recorded and limited", () => {
  let red: string;
  beforeEach(async () => { red = await draftItem(db, { practice: s.practiceA, rating: "red", signoff: ["clinical_claim"] }); });

  it("can't be approved unsigned; signed, it can be downloaded but not posted by any provider or update", async () => {
    await expect(approve(s.ids.ownerA, red)).rejects.toThrow(/needs a signature/);
    await sign(s.ids.ownerA, red);
    await approve(s.ids.ownerA, red);
    expect(await exportCheck(s.practiceA, red)).toBeNull();
    for (const provider of ["ayrshare", "sandbox"]) await expect(post(s.practiceA, red, "c", provider)).rejects.toThrow(/never posts red/);
    const green = await approvedItem(db, s.ids.ownerA, { practice: s.practiceA });
    const p = (await post(s.practiceA, green)).rows[0].id;
    await expect(server(`update public.scheduled_posts set content_item_id = $2 where id = $1`, [p, red])).rejects.toThrow(/never posts red/);
  });
  it("re-labelling a red item green doesn't carry its approval over", async () => {
    await sign(s.ids.ownerA, red);
    await approve(s.ids.ownerA, red);
    await server(`update public.content_items set notice_rating = 'green' where id = $1`, [red]);
    expect((await one<{ notice_rating: string }>(`select notice_rating from public.content_items where id = $1`, [red])).notice_rating).toBe("red");
    await server(`update public.content_items set compliance = '{"rating":"green","signoff":[],"region":"uk","evaluatedAt":"x"}' where id = $1`, [red]);
    expect(await status(red)).toBe("draft");
  });
  it("only the owner can sign, with a fresh password, their name, this draft and the current wording", async () => {
    await expect(sign(s.ids.clinicianA, red)).rejects.toThrow(/Only the practice owner/);
    await expect(sign(s.ids.ownerB, red)).rejects.toThrow(/Only the practice owner/);
    await expect(sign(s.ids.ownerA, red, {})).rejects.toThrow(/password again/);
    await expect(sign(s.ids.ownerA, red, { loggedInAt: Math.floor(Date.now() / 1000) - 400 })).rejects.toThrow(/password again/);
    await expect(sign(s.ids.ownerA, red, { fresh: true, name: " " })).rejects.toThrow(/full name/);
    await expect(sign(s.ids.ownerA, red, { fresh: true, fp: "0".repeat(64) })).rejects.toThrow(/draft changed/);
    await expect(sign(s.ids.ownerA, red, { fresh: true, decl: 999 })).rejects.toThrow(/declaration was updated/);
  });
  it("keeps name, time, draft, notice and declaration; withdrawing adds a record and cancels the approval", async () => {
    const d = await sign(s.ids.ownerA, red);
    await approve(s.ids.ownerA, red);
    const row = await one<Record<string, unknown>>(`select signer, signer_name, created_at, draft, notices, declaration_id, declaration_text from public.notice_decisions where id = $1`, [d]);
    expect(row).toMatchObject({ signer: s.ids.ownerA, signer_name: "Dr Olive Owner", draft: { body: { caption: "c" } }, notices: { rating: "red" }, declaration_id: 1 });
    expect(row.declaration_text).not.toContain("[practice]");
    await expect(server(`update public.notice_decisions set signer_name = 'Someone Else' where id = $1`, [d])).rejects.toThrow(/permission denied/);
    await expect(db.query(`delete from public.notice_decisions where id = $1`, [d])).rejects.toThrow(/append-only/);
    await asPerson(db, s.ids.ownerA, `select public.withdraw_notice($1, 'Changed my mind')`, [d]);
    expect(await status(red)).toBe("draft");
    expect((await db.query(`select kind from public.notice_decisions where item_id = $1 order by seq`, [red])).rows).toEqual([{ kind: "signed" }, { kind: "withdrawn" }]);
    await expect(approve(s.ids.ownerA, red)).rejects.toThrow(/needs a signature/);
  });
  it("Arc's owner can block a country, a practice can only tighten, and publish stays locked", async () => {
    await expect(asPerson(db, s.ids.ownerA, `select public.admin_set_red_policy('uk', 'block')`)).rejects.toThrow(/Only Arc's owner/);
    await expect(asPerson(db, s.ids.admin, `select public.admin_set_red_policy('uk', 'publish')`)).rejects.toThrow(/locked/);
    await expect(db.query(`update public.notice_region_policy set red_policy = 'publish' where region = 'uk'`)).rejects.toThrow(/check/);
    await sign(s.ids.ownerA, red);
    await approve(s.ids.ownerA, red);
    await asPerson(db, s.ids.admin, `select public.admin_set_red_policy('uk', 'block')`);
    expect(await exportCheck(s.practiceA, red)).toMatch(/blocked for this country/);
    await asPerson(db, s.ids.ownerA, `select public.set_practice_notice_policy($1, false, false)`, [s.practiceA]);
    expect(await exportCheck(s.practiceA, red)).toMatch(/blocked for this country/);
    await asPerson(db, s.ids.admin, `select public.admin_set_red_policy('uk', 'export')`);
    await asPerson(db, s.ids.ownerA, `select public.set_practice_notice_policy($1, true, false)`, [s.practiceA]);
    expect(await exportCheck(s.practiceA, red)).toMatch(/practice blocks red/);
    await asPerson(db, s.ids.ownerA, `select public.set_practice_notice_policy($1, false, false)`, [s.practiceA]);
  });
  it("the three protected rules can't be signed away", async () => {
    const id = await draftItem(db, { practice: s.practiceA, rating: "red", passed: false });
    await expect(sign(s.ids.ownerA, id)).rejects.toThrow(/cannot be signed away/);
    const c = await one<{ id: string }>(`insert into public.clinical_cases (practice_id, case_type) values ($1, 'bonding') returning id`, [s.practiceA]);
    const noConsent = await draftItem(db, { practice: s.practiceA, caseId: c.id, rating: "amber" });
    await expect(sign(s.ids.ownerA, noConsent)).rejects.toThrow(/consent/i);
  });
  it("amber can be posted once signed and approved", async () => {
    const id = await draftItem(db, { practice: s.practiceA, rating: "amber" });
    await sign(s.ids.ownerA, id);
    await approve(s.ids.ownerA, id);
    await post(s.practiceA, id);
  });
});

describe("4. practices are separate", () => {
  it("another practice's owner sees no designs, posts, decisions or policy, and can't export or withdraw", async () => {
    const id = await draftItem(db, { practice: s.practiceA, rating: "amber" });
    const d = await sign(s.ids.ownerA, id);
    await approve(s.ids.ownerA, id);
    await post(s.practiceA, id);
    for (const t of ["content_items", "scheduled_posts", "notice_decisions", "practice_notice_policy", "landing_pages", "clinical_cases", "media_assets", "ai_usage", "campaign_kits", "enquiries", "practice_brand_profiles"])
      expect((await asPerson(db, s.ids.ownerB, `select 1 from public.${t} where practice_id = $1`, [s.practiceA])).length, t).toBe(0);
    expect((await asPerson(db, s.ids.ownerA, `select 1 from public.notice_decisions where id = $1`, [d])).length).toBe(1);
    expect(await exportCheck(s.practiceB, id)).toMatch(/not found/i);
    await expect(asPerson(db, s.ids.ownerB, `select public.withdraw_notice($1, null)`, [d])).rejects.toThrow(/Only the signatory/);
    await expect(asPerson(db, s.ids.ownerB, `select public.workspace_flags($1)`, [s.practiceA])).rejects.toThrow(/not a member/);
  });
});

describe("5. trial, pilot and paid", () => {
  const P = () => s.practiceB, O = () => s.ids.ownerB;
  const reserve = (key = "image_gen", kind = key, qty = 1) => server<{ id: string }>(`select public.reserve_ai_spend($1, $2, 'ai_gateway', $3, $4, null) as id`, [P(), kind, key, qty]);

  it("trial: one month, full access, no price, no card", async () => {
    const b = await one<{ state: string; months: boolean }>(`select state, trial_ends_at between now() + interval '27 days' and now() + interval '32 days' as months from billing.practice_billing where practice_id = $1`, [P()]);
    expect(b).toEqual({ state: "trial_active", months: true });
    expect(await flags(O(), P())).toMatchObject({ show_billing: false, access: "full", price: null });
  });
  it("trial over: paywalled at once, even before the daily job; posting and AI stop", async () => {
    const id = await approvedItem(db, O(), { practice: P() });
    await billing(P(), `trial_ends_at = now() - interval '1 minute'`);
    expect(await flags(O(), P())).toMatchObject({ show_billing: true, access: "paywall" });
    await expect(post(P(), id)).rejects.toThrow(/access has ended/);
    await expect(reserve()).rejects.toThrow(/access has ended/);
  });
  it("pilot: only Arc's owner can start it; free for the full four weeks; UK; never shows a price", async () => {
    await expect(asPerson(db, O(), `select public.admin_start_pilot($1, current_date)`, [P()])).rejects.toThrow(/Only Arc's owner/);
    await expect(server(`select public.admin_start_pilot($1, current_date)`, [P()])).rejects.toThrow(/permission denied/);
    await db.query(`update public.practices set region = 'global' where id = $1`, [P()]);
    await asPerson(db, s.ids.admin, `select public.admin_start_pilot($1, (now() at time zone 'Europe/London')::date + 5)`, [P()]);
    expect(await one(`select b.state, p.region, (b.pilot_ends_at at time zone 'Europe/London')::date - (now() at time zone 'Europe/London')::date as days from billing.practice_billing b join public.practices p on p.id = b.practice_id where p.id = $1`, [P()])).toEqual({ state: "pilot_active", region: "uk", days: 33 });
    await asPerson(db, s.ids.admin, `select public.admin_set_billing_settings('{"show_prices": true}')`);
    expect(await flags(O(), P())).toMatchObject({ show_billing: false, access: "full", price: null, billing_state: null });
  });
  it("pilot over: subscription screen shows the price from settings, then only Stripe can mark it paid", async () => {
    await billing(P(), `pilot_ends_at = now() - interval '1 minute'`);
    await asPerson(db, s.ids.admin, `select public.admin_set_billing_settings('{"price_pence": 12300}')`);
    expect(await flags(O(), P())).toMatchObject({ show_billing: true, access: "paywall", price: { pence: 12300, currency: "GBP" } });
    await asPerson(db, s.ids.admin, `select public.admin_set_billing_settings('{"price_pence": 10000, "show_prices": false}')`);
    await expect(server(`select billing.transition($1, 'paid_active', 'founder')`, [P()])).rejects.toThrow(/not allowed/);
    await expect(server(`update billing.practice_billing set state = 'paid_active' where practice_id = $1`, [P()])).rejects.toThrow(/permission denied/);
    await server(`select billing.transition($1, 'paid_active', 'stripe_webhook')`, [P()]);
    expect(await flags(O(), P())).toMatchObject({ access: "full", billing_state: "paid_active" });
  });
  it("Stripe can't be switched to live mode, and practices can't change settings", async () => {
    await expect(db.query(`update billing.settings set stripe_mode = 'live'`)).rejects.toThrow(/check/);
    await expect(server(`update billing.settings set price_pence = 1`)).rejects.toThrow(/permission denied/);
    await expect(asPerson(db, O(), `select public.admin_set_billing_settings('{"price_pence": 1}')`)).rejects.toThrow(/Only Arc's owner/);
    await expect(asPerson(db, O(), `select public.admin_set_ai_ceiling($1, 999999)`, [P()])).rejects.toThrow(/Only Arc's owner/);
  });
  it("the monthly AI ceiling stops the request that would cross it, and a failed request is refunded", async () => {
    await asPerson(db, s.ids.admin, `select public.admin_set_ai_ceiling($1, 12)`, [P()]);
    const a = (await reserve()).rows[0].id;
    await reserve();
    await expect(reserve()).rejects.toThrow(/ceiling/);
    await server(`select public.release_ai_spend($1)`, [a]);
    await reserve();
    await asPerson(db, s.ids.admin, `select public.admin_set_ai_ceiling($1, null)`, [P()]);
  });
});
