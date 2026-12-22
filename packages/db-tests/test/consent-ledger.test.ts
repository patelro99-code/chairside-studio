/**
 * Consent ledger v1. Cases follow the adversarial matrix Gemini drafted (numbers in brackets).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { approvedItem, asRole, freshDb, MIGRATIONS_DIR, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
const user = (sub: string): Who => ({ role: "authenticated", sub });
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
let n = 0;
const hex = () => (++n).toString(16).padStart(64, "0");

/** A clinical case with one photo whose face status is `faces` (true/false/null), added `addedAgo` ago. */
async function newCase(opts: { practice?: string; type?: string; faces?: boolean | null; status?: string } = {}) {
  const practice = opts.practice ?? s.practiceA;
  const asset = (await one<{ id: string }>(`insert into public.media_assets (practice_id, source, original_path, status, sha256) values ($1, 'dropbox', 'x', 'ready', $2) returning id`, [practice, hex()])).id;
  await db.query(`insert into public.ingestion_jobs (practice_id, provider, trigger, remote_ref_hash, asset_id, faces_visible) values ($1, 'dropbox', 'poll', $2, $3, $4)`, [practice, hex(), asset, opts.faces === undefined ? false : opts.faces]);
  const id = (await one<{ id: string }>(`insert into public.clinical_cases (practice_id, case_type, before_asset_ids, after_asset_ids, status) values ($1, $2, $3, '{}', 'collecting') returning id`, [practice, opts.type ?? "bonding", [asset]])).id;
  if (opts.status) await db.query(`update public.clinical_cases set status = $2 where id = $1`, [id, opts.status]);
  return { id, asset };
}
const grant = (caseId: string, who = s.ids.clinicianA, o: { channels?: string; fullFace?: boolean; checked?: boolean; signed?: string; expires?: string | null } = {}) =>
  as(user(who), (tx) =>
    tx.query<{ s: Record<string, unknown> }>(`select public.record_case_consent($1, $2::text[], $3, $4::date, $5::date, null, 'v1', $6) as s`, [
      caseId,
      o.channels ?? "{social,web,email,print,in_practice}",
      o.fullFace ?? false,
      o.signed ?? "today",
      o.expires ?? null,
      o.checked ?? true,
    ]),
  );
const revoke = (caseId: string, who = s.ids.clinicianA, reason: string | null = null) =>
  as(user(who), (tx) => tx.query<{ r: { cancelled: number; blocked_kits: number; published: unknown[]; cancelled_posts: unknown[] } }>(`select public.revoke_case_consent($1, $2) as r`, [caseId, reason]));
const allows = async (caseId: string, channel: string | null, at = "now") =>
  (await one<{ r: string | null }>(`select private.consent_allows($1, $2, $3::timestamptz) as r`, [caseId, channel, at])).r;
const state = async (caseId: string, at = "now") => (await one<{ s: { active: boolean; state: string } }>(`select private.case_consent($1, $2::timestamptz) as s`, [caseId, at])).s;

async function itemAndPost(caseId: string, format = "carousel", status = "queued") {
  const item = await approvedItem(db, s.ids.clinicianA, { practice: s.practiceA, format, caseId });
  const post = (await one<{ id: string }>(
    `insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider, status, provider_post_id) values ($1, $2, '{instagram}', 'c', now() + interval '1 day', 'ayrshare', $3, 'ayr-' || gen_random_uuid()) returning id`,
    [s.practiceA, item, status],
  )).id;
  return { item, post };
}

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
});

describe("ledger shape and ordering", () => {
  it("[1,2] same-transaction grant/revoke: the later event wins (seq breaks created_at ties)", async () => {
    const a = await newCase();
    await as(user(s.ids.clinicianA), async (tx) => {
      await tx.query(`select public.record_case_consent($1, '{social}', false, current_date, null, null, 'v1', true)`, [a.id]);
      await tx.query(`select public.revoke_case_consent($1, null)`, [a.id]);
    });
    expect(await state(a.id)).toMatchObject({ active: false, state: "revoked" });
    const b = await newCase();
    await as(user(s.ids.clinicianA), async (tx) => {
      await tx.query(`select public.revoke_case_consent($1, null)`, [b.id]);
      await tx.query(`select public.record_case_consent($1, '{social}', false, current_date, null, null, 'v1', true)`, [b.id]);
    });
    expect(await state(b.id)).toMatchObject({ active: true, state: "granted" });
  });

  it("[3] invalid event shapes are refused", async () => {
    const c = await newCase();
    const ins = (kind: string, channels: string, hash: string | null = hex()) =>
      db.query(`insert into public.case_consent_events (practice_id, case_id, kind, channels, signed_on, hash, hash_basis) values ($1, $2, $3, $4::text[], current_date, $5, 'document_sha256')`, [s.practiceA, c.id, kind, channels, hash]);
    await expect(ins("grant", "{}")).rejects.toThrow(/consent_event_shape/);
    await expect(ins("revoke", "{social}")).rejects.toThrow(/consent_event_shape/);
    await expect(ins("grant", "{billboards}")).rejects.toThrow(/consent_event_shape/);
    await expect(ins("grant", "{social}", "not64hex")).rejects.toThrow(/check/);
  });

  it("[4] the actor is always the signed-in user, events are audited, and the chain still verifies", async () => {
    const c = await newCase();
    const before = (await one<{ n: number }>(`select count(*)::int as n from audit.log where table_name like '%case_consent_events'`)).n;
    await grant(c.id);
    await revoke(c.id, s.ids.marketingA);
    const ev = await db.query<{ kind: string; actor: string }>(`select kind, actor from public.case_consent_events where case_id = $1 order by seq`, [c.id]);
    expect(ev.rows).toEqual([{ kind: "grant", actor: s.ids.clinicianA }, { kind: "revoke", actor: s.ids.marketingA }]);
    expect((await one<{ n: number }>(`select count(*)::int as n from audit.log where table_name like '%case_consent_events'`)).n).toBe(before + 2);
    expect((await one<{ first_broken_id: string | null }>(`select first_broken_id from audit.verify_chain()`)).first_broken_id).toBeNull();
  });

  it("[34] append-only for every role, including truncate", async () => {
    const c = await newCase();
    await grant(c.id);
    await expect(db.query(`update public.case_consent_events set channels = '{social}' where case_id = $1`, [c.id])).rejects.toThrow(/append-only/);
    await expect(db.query(`delete from public.case_consent_events where case_id = $1`, [c.id])).rejects.toThrow(/append-only/);
    await expect(db.query(`truncate public.case_consent_events`)).rejects.toThrow(/append-only/);
    for (const who of [user(s.ids.ownerA), { role: "anon" } as Who, { role: "service_role" } as Who]) {
      await expect(as(who, (tx) => tx.query(`update public.case_consent_events set reason = 'x'`))).rejects.toThrow(/permission denied|append-only/);
      await expect(as(who, (tx) => tx.query(`delete from public.case_consent_events`))).rejects.toThrow(/permission denied|append-only/);
    }
    await expect(as(user(s.ids.clinicianA), (tx) => tx.query(`insert into public.case_consent_events (practice_id, case_id, kind) values ($1, $2, 'revoke')`, [s.practiceA, c.id]))).rejects.toThrow(/permission denied/);
  });
});

describe("expiry in UK dates", () => {
  const withExpiry = async (expires: string) => {
    const c = await newCase();
    await db.query(
      `insert into public.case_consent_events (practice_id, case_id, kind, channels, photos_checked_no_full_face, signed_on, expires_on, hash, hash_basis) values ($1, $2, 'grant', '{social}', true, '2026-01-01', $3, $4, 'document_sha256')`,
      [s.practiceA, c.id, expires, hex()],
    );
    return c.id;
  };
  it("[5] winter (GMT): valid all day on the expiry date, expired from midnight", async () => {
    const c = await withExpiry("2026-12-15");
    expect((await state(c, "2026-12-15T23:59:59Z")).active).toBe(true);
    expect(await state(c, "2026-12-16T00:00:00Z")).toMatchObject({ active: false, state: "expired" });
  });
  it("[6] summer (BST): expires at London midnight, which is 23:00 UTC", async () => {
    const c = await withExpiry("2026-07-15");
    expect((await state(c, "2026-07-15T22:59:59Z")).active).toBe(true);
    expect(await state(c, "2026-07-15T23:00:00Z")).toMatchObject({ active: false, state: "expired" });
  });
  it("[7] clocks-go-back day", async () => {
    const c = await withExpiry("2026-10-25");
    expect((await state(c, "2026-10-25T23:59:59Z")).active).toBe(true);
    expect((await state(c, "2026-10-26T00:00:00Z")).active).toBe(false);
  });
});

describe("recording consent", () => {
  it("[8,9,10,11] refuses already-expired, inverted and future dates; accepts a valid backdated grant", async () => {
    const c = await newCase({ status: "needs_consent" });
    await expect(grant(c.id, s.ids.clinicianA, { signed: "2026-01-01", expires: "2026-01-02" })).rejects.toThrow(/already expired/);
    await expect(grant(c.id, s.ids.clinicianA, { signed: "today", expires: "yesterday" })).rejects.toThrow(/already expired/);
    await expect(grant(c.id, s.ids.clinicianA, { signed: "tomorrow" })).rejects.toThrow(/future/);
    expect((await one<{ n: number }>(`select count(*)::int as n from public.case_consent_events where case_id = $1`, [c.id])).n).toBe(0);
    await grant(c.id, s.ids.clinicianA, { signed: "2026-11-01", expires: "2099-11-01" });
    expect(await one(`select status, consent_status from public.clinical_cases where id = $1`, [c.id])).toEqual({ status: "ready", consent_status: "recorded" });
  });

  it("[14] a case can't be pushed to ready without consent", async () => {
    const c = await newCase();
    await expect(db.query(`update public.clinical_cases set status = 'ready' where id = $1`, [c.id])).rejects.toThrow(/Consent gate/);
  });

  it("[20,21,22,23,24,25] roles and tenants", async () => {
    const c = await newCase();
    await expect(grant(c.id, s.ids.marketingA)).rejects.toThrow(/clinician or owner/);
    await expect(grant(c.id, s.ids.ownerB)).rejects.toThrow(/clinician or owner/);
    await expect(grant(c.id, s.ids.admin)).rejects.toThrow(/clinician or owner/);
    await expect(as({ role: "anon" }, (tx) => tx.query(`select public.record_case_consent($1, '{social}', false, current_date)`, [c.id]))).rejects.toThrow(/permission denied/);
    await grant(c.id, s.ids.ownerA);
    await expect(revoke(c.id, s.ids.ownerB)).rejects.toThrow(/can't withdraw/);
    await expect(as({ role: "anon" }, (tx) => tx.query(`select public.revoke_case_consent($1)`, [c.id]))).rejects.toThrow(/permission denied/);
    await expect(as(user(s.ids.clinicianA), (tx) => tx.query(`select public.attest_case_consent($1)`, [c.id]))).rejects.toThrow(/permission denied/);
    const seen = await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.case_consent_events where case_id = $1`, [c.id]));
    expect(seen.rows).toEqual([]);
    expect((await as(user(s.ids.marketingA), (tx) => tx.query(`select id from public.case_consent_events where case_id = $1`, [c.id]))).rows).toHaveLength(1);
    await expect(as({ role: "authenticated", sub: s.ids.clinicianA }, (tx) => tx.query(`select public.consent_check($1)`, [c.id]))).rejects.toThrow(/permission denied/);
  });

  it("[19] the event's practice must match the case's practice", async () => {
    const c = await newCase();
    await expect(
      db.query(`insert into public.case_consent_events (practice_id, case_id, kind) values ($1, $2, 'revoke')`, [s.practiceB, c.id]),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("withdrawal and its effects", () => {
  it("[12,13,15,16,17] blocks the campaign, cancels queued posts, lists live ones, flags in-flight ones; re-grant doesn't unblock", async () => {
    const c = await newCase();
    await grant(c.id);
    await db.query(`update public.clinical_cases set status = 'ready' where id = $1`, [c.id]);
    const kit = (await one<{ id: string }>(`select public.start_campaign_kit($1, $2, 'Bonding', '{carousel}') as id`, [s.practiceA, c.id])).id;
    await db.query(`update public.campaign_kits set status = 'ready_for_review' where id = $1`, [kit]);
    const queued = await itemAndPost(c.id);
    const publishing = await itemAndPost(c.id, "carousel", "queued");
    await db.query(`update public.scheduled_posts set status = 'publishing' where id = $1`, [publishing.post]);
    const live = await itemAndPost(c.id, "carousel", "queued");
    await db.query(`update public.scheduled_posts set status = 'published', post_urls = '{"instagram":"https://instagram.com/p/1"}' where id = $1`, [live.post]);
    await db.query(`update public.content_items set kit_id = $2 where case_id = $1`, [c.id, kit]);

    const r = (await revoke(c.id, s.ids.marketingA, null)).rows[0].r;
    expect(r.cancelled).toBe(1);
    expect(r.blocked_kits).toBe(1);
    expect(r.published).toHaveLength(2); // the live post and the in-flight one
    expect(r.cancelled_posts).toEqual([expect.objectContaining({ id: queued.post, provider: "ayrshare", provider_post_id: expect.stringMatching(/^ayr-/), status: "cancel_pending" })]);
    // Already handed to Ayrshare: pending until the provider confirms the cancel.
    expect(await one(`select status from public.scheduled_posts where id = $1`, [queued.post])).toEqual({ status: "cancel_pending" });
    expect(await one(`select consent_status from public.clinical_cases where id = $1`, [c.id])).toEqual({ consent_status: "revoked" });
    expect((await one<{ b: string | null }>(`select consent_blocked_at as b from public.campaign_kits where id = $1`, [kit])).b).not.toBeNull();

    // In-flight publish completes: recorded and flagged for takedown, not lost.
    await db.query(`update public.scheduled_posts set status = 'published', provider_post_id = 'ext_123' where id = $1`, [publishing.post]);
    expect(await one(`select provider_post_id, consent_flag from public.scheduled_posts where id = $1`, [publishing.post])).toEqual({ provider_post_id: "ext_123", consent_flag: "published_after_revoke" });

    // Nothing new can be queued or move to publishing.
    await expect(db.query(`update public.scheduled_posts set status = 'queued' where id = $1`, [queued.post])).rejects.toThrow(/consent/i);
    await expect(itemAndPost(c.id)).rejects.toThrow(/consent/i);

    // A pending cancel can't be re-queued; the provider's confirmation completes it.
    await expect(db.query(`update public.scheduled_posts set status = 'queued' where id = $1`, [queued.post])).rejects.toThrow(/consent/i);
    await db.query(`update public.scheduled_posts set status = 'cancelled' where id = $1`, [queued.post]);

    // Re-granting restores the case but leaves the blocked campaign blocked.
    await grant(c.id, s.ids.clinicianA, { channels: "{social}" });
    expect((await state(c.id)).active).toBe(true);
    expect((await one<{ b: string | null }>(`select consent_blocked_at as b from public.campaign_kits where id = $1`, [kit])).b).not.toBeNull();
    await expect(itemAndPost(c.id)).rejects.toThrow(/blocked/);

    // Archiving the dead blocked campaign frees the case for a new one.
    await db.query(`update public.campaign_kits set status = 'archived' where id = $1`, [kit]);
    await expect(itemAndPost(c.id)).resolves.toBeTruthy();
  });

  it("a cancel that loses the race with the provider is recorded as published and flagged", async () => {
    const c = await newCase();
    await grant(c.id);
    const { post } = await itemAndPost(c.id);
    await revoke(c.id);
    expect(await one(`select status from public.scheduled_posts where id = $1`, [post])).toEqual({ status: "cancel_pending" });
    await db.query(`update public.scheduled_posts set status = 'published', post_urls = '{"instagram":"https://instagram.com/p/z"}' where id = $1`, [post]);
    expect(await one(`select status, consent_flag from public.scheduled_posts where id = $1`, [post])).toEqual({ status: "published", consent_flag: "published_after_revoke" });
  });

  it("sandbox posts (never left Chairside) are cancelled outright", async () => {
    const c = await newCase();
    await grant(c.id);
    const item = await approvedItem(db, s.ids.clinicianA, { practice: s.practiceA, caseId: c.id });
    const post = (await one<{ id: string }>(`insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider) values ($1, $2, '{instagram}', 'c', now() + interval '1 day', 'sandbox') returning id`, [s.practiceA, item])).id;
    await revoke(c.id);
    expect(await one(`select status from public.scheduled_posts where id = $1`, [post])).toEqual({ status: "cancelled" });
  });

  it("[26] erasing the vault patient revokes, whatever the ledger says", async () => {
    const patient = (await one<{ id: string }>(`insert into public.vault_patients (practice_id, label, consent_recorded_at, ref_hash, wrapped_dek, kek_fingerprint) values ($1, 'P-1', now(), $2, '\\x00', 'kek') returning id`, [s.practiceA, hex()])).id;
    const c = await newCase();
    await db.query(`update public.clinical_cases set vault_patient_id = $2 where id = $1`, [c.id, patient]);
    await grant(c.id);
    expect((await state(c.id)).active).toBe(true);
    await db.query(`update public.vault_patients set shredded_at = now(), wrapped_dek = null where id = $1`, [patient]);
    expect(await state(c.id)).toMatchObject({ active: false, state: "revoked" });
    expect(await allows(c.id, "social")).toMatch(/withdrawn/);
  });

  it("[35] the expiry sweep applies the same effects once (idempotent)", async () => {
    const c = await newCase();
    await db.query(
      `insert into public.case_consent_events (practice_id, case_id, kind, channels, photos_checked_no_full_face, signed_on, expires_on, hash, hash_basis) values ($1, $2, 'grant', '{social}', true, '2026-01-01', '2026-01-31', $3, 'document_sha256')`,
      [s.practiceA, c.id, hex()],
    );
    // A post queued back when consent was valid (written directly; the trigger would refuse it now).
    await db.query(`alter table public.content_items disable trigger content_items_zz_signoff`);
    const item = (await one<{ id: string }>(`insert into public.content_items (practice_id, format, topic, engine, body, case_id, status, compliance_passed) values ($1, 'carousel', 'Bonding', 'extractive', '{}', $2, 'approved', true) returning id`, [s.practiceA, c.id])).id;
    await db.query(`alter table public.content_items enable trigger content_items_zz_signoff`);
    await db.query(`alter table public.scheduled_posts disable trigger scheduled_posts_consent`);
    await db.query(`alter table public.scheduled_posts disable trigger scheduled_posts_approved`);
    await db.query(`insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider) values ($1, $2, '{instagram}', 'c', now() + interval '1 day', 'sandbox')`, [s.practiceA, item]);
    await db.query(`alter table public.scheduled_posts enable trigger scheduled_posts_consent`);
    await db.query(`alter table public.scheduled_posts enable trigger scheduled_posts_approved`);
    const first = await one<{ r: { cases: number } }>(`select public.sweep_expired_consent() as r`);
    expect(first.r.cases).toBeGreaterThanOrEqual(1);
    expect(await one(`select status from public.scheduled_posts where content_item_id = $1`, [item])).toEqual({ status: "cancelled" });
    expect(await one(`select consent_status from public.clinical_cases where id = $1`, [c.id])).toEqual({ consent_status: "expired" });
    const again = await one<{ r: { cases: number } }>(`select public.sweep_expired_consent() as r`);
    expect(again.r.cases).toBe(0);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select public.sweep_expired_consent()`))).rejects.toThrow(/permission denied/);
  });
});

describe("full faces and channels", () => {
  it("[27] non-clinical cases need no consent", async () => {
    const c = await newCase({ type: "team_lifestyle", faces: null });
    expect(await allows(c.id, "print")).toBeNull();
  });

  it("[28-31] face matrix", async () => {
    const cases: Array<[boolean | null, boolean, boolean, RegExp | null]> = [
      [false, false, false, null],
      [true, false, true, /full face is visible/],
      [true, true, false, null],
      [null, false, false, /haven't been checked/],
      [null, false, true, null],
      [null, true, false, null],
    ];
    for (const [faces, fullFace, checked, expected] of cases) {
      const c = await newCase({ faces });
      await grant(c.id, s.ids.clinicianA, { fullFace, checked });
      const r = await allows(c.id, "social");
      if (expected) expect(r, `faces=${faces} fullFace=${fullFace} checked=${checked}`).toMatch(expected);
      else expect(r, `faces=${faces} fullFace=${fullFace} checked=${checked}`).toBeNull();
    }
  });

  it("[32] a 'no full face' check doesn't cover photos added afterwards", async () => {
    const c = await newCase({ faces: null });
    await grant(c.id, s.ids.clinicianA, { checked: true });
    expect(await allows(c.id, "social")).toBeNull();
    const later = (await one<{ id: string }>(`insert into public.media_assets (practice_id, source, original_path, status, sha256, created_at) values ($1, 'dropbox', 'y', 'ready', $2, now() + interval '1 minute') returning id`, [s.practiceA, hex()])).id;
    await db.query(`insert into public.ingestion_jobs (practice_id, provider, trigger, remote_ref_hash, asset_id) values ($1, 'dropbox', 'poll', $2, $3)`, [s.practiceA, hex(), later]);
    await db.query(`update public.clinical_cases set after_asset_ids = array[$2::uuid] where id = $1`, [c.id, later]);
    expect(await allows(c.id, "social")).toMatch(/haven't been checked/);
  });

  it("[33] each channel only allows its own formats; unknown formats fail closed", async () => {
    const formats: Record<string, string> = { carousel: "social", reel: "social", story: "social", social_post: "social", gbp_post: "web", newsletter: "email", follow_up_email: "email", leaflet: "print", tv_video: "in_practice" };
    for (const ch of ["social", "web", "email", "print", "in_practice"]) {
      const c = await newCase();
      await grant(c.id, s.ids.clinicianA, { channels: `{${ch}}` });
      for (const [f, fch] of Object.entries(formats)) {
        const r = (await one<{ r: string | null }>(`select private.consent_allows($1, private.channel_for_format($2)) as r`, [c.id, f])).r;
        if (fch === ch) expect(r, `${ch} allows ${f}`).toBeNull();
        else expect(r, `${ch} blocks ${f}`).toMatch(/doesn't cover/);
      }
      expect((await one<{ r: string | null }>(`select private.consent_allows($1, private.channel_for_format('hologram')) as r`, [c.id])).r).toMatch(/doesn't cover/);
    }
  });

  it("C1: a kit can't start without consent covering the photos", async () => {
    const c = await newCase({ faces: true });
    await grant(c.id, s.ids.clinicianA, { fullFace: false });
    await db.query(`update public.clinical_cases set status = 'ready' where id = $1`, [c.id]);
    await expect(db.query(`select public.start_campaign_kit($1, $2, 'K', '{carousel}')`, [s.practiceA, c.id])).rejects.toThrow(/^consent: A full face/);
  });

  it("migrations re-apply cleanly", async () => {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, "20261213002100_consent_ledger.sql"), "utf8"));
    await db.exec(readFileSync(join(MIGRATIONS_DIR, "20261213002200_consent_hardening.sql"), "utf8"));
  });
});
