/**
 * Phase 0 of the revenue OS RFC: live consent state for photo access, the mid-send revoke
 * fallback (cancelled -> cancel_pending with the provider id), and explicit campaign unblock.
 */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
const user = (sub: string): Who => ({ role: "authenticated", sub });
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];
let n = 0;
const hex = () => (++n + 5000).toString(16).padStart(64, "0");

async function newCase(practice = s.practiceA) {
  const asset = (await one<{ id: string }>(`insert into public.media_assets (practice_id, source, original_path, status, sha256) values ($1, 'dropbox', 'x', 'ready', $2) returning id`, [practice, hex()])).id;
  await db.query(`insert into public.ingestion_jobs (practice_id, provider, trigger, remote_ref_hash, asset_id, faces_visible) values ($1, 'dropbox', 'poll', $2, $3, false)`, [practice, hex(), asset]);
  const id = (await one<{ id: string }>(`insert into public.clinical_cases (practice_id, case_type, before_asset_ids, after_asset_ids, status) values ($1, 'bonding', $2, '{}', 'collecting') returning id`, [practice, [asset]])).id;
  return { id, asset };
}
const grant = (caseId: string, expires: string | null = null) =>
  as(user(s.ids.clinicianA), (tx) =>
    tx.query(`select public.record_case_consent($1, '{social,web,email,print,in_practice}'::text[], false, 'today'::date, $2::date, null, 'v1', true)`, [caseId, expires]),
  );
const revoke = (caseId: string) => as(user(s.ids.clinicianA), (tx) => tx.query(`select public.revoke_case_consent($1, null)`, [caseId]));
const active = async (caseId: string) => (await one<{ a: boolean }>(`select public.case_consent_active($1) as a`, [caseId])).a;

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
});

describe("live consent for photo access", () => {
  it("reflects missing, granted, revoked and lapsed consent without waiting for the sweep", async () => {
    const c = await newCase();
    expect(await active(c.id)).toBe(false); // missing
    await grant(c.id);
    expect(await active(c.id)).toBe(true);
    await revoke(c.id);
    expect(await active(c.id)).toBe(false);

    // Expired yesterday: the stored status may still say "recorded" until the sweep runs.
    const e = await newCase();
    await grant(e.id, "tomorrow");
    const lapsed = await one<{ a: boolean }>(`select coalesce((private.case_consent($1, now() + interval '3 days') ->> 'active')::boolean, false) as a`, [e.id]);
    expect(lapsed.a).toBe(false);
  });

  it("is not callable by signed-in users or the public", async () => {
    const c = await newCase();
    await expect(as(user(s.ids.marketingA), (tx) => tx.query(`select public.case_consent_active($1)`, [c.id]))).rejects.toThrow(/permission/i);
    await expect(as({ role: "anon" }, (tx) => tx.query(`select public.case_consent_active($1)`, [c.id]))).rejects.toThrow(/permission/i);
  });
});

describe("mid-send revoke fallback", () => {
  it("records the provider id and moves cancelled -> cancel_pending without tripping C2", async () => {
    const c = await newCase();
    await grant(c.id);
    const item = (await one<{ id: string }>(`insert into public.content_items (practice_id, format, topic, engine, body, case_id, status, compliance_passed) values ($1, 'carousel', 'Bonding', 'extractive', '{}', $2, 'approved', true) returning id`, [s.practiceA, c.id])).id;
    // Queued, handed to the provider, but its id has not come back yet.
    const post = (await one<{ id: string }>(`insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider, status) values ($1, $2, '{instagram}', 'c', now() + interval '1 hour', 'ayrshare', 'queued') returning id`, [s.practiceA, item])).id;
    await revoke(c.id);
    expect(await one(`select status, provider_post_id from public.scheduled_posts where id = $1`, [post])).toEqual({ status: "cancelled", provider_post_id: null });

    // The guarded "still queued" update finds nothing, so the app writes the fallback.
    const kept = await db.query(`update public.scheduled_posts set provider_post_id = 'ayr-late', status = 'queued' where id = $1 and status = 'queued' returning id`, [post]);
    expect(kept.rows).toHaveLength(0);
    await db.query(`update public.scheduled_posts set provider_post_id = 'ayr-late', status = 'cancel_pending', cancel_requested_at = now() where id = $1`, [post]);
    expect(await one(`select status, provider_post_id from public.scheduled_posts where id = $1`, [post])).toEqual({ status: "cancel_pending", provider_post_id: "ayr-late" });

    // The provider confirms the cancel, or reports it went out (flagged for takedown).
    await db.query(`update public.scheduled_posts set status = 'cancelled' where id = $1`, [post]);
    expect(await one(`select status from public.scheduled_posts where id = $1`, [post])).toEqual({ status: "cancelled" });
  });
});

describe("explicit campaign unblock", () => {
  async function blockedKit() {
    const c = await newCase();
    await grant(c.id);
    await db.query(`update public.clinical_cases set status = 'ready' where id = $1`, [c.id]);
    const kit = (await one<{ id: string }>(`select public.start_campaign_kit($1, $2, 'Bonding', '{carousel}') as id`, [s.practiceA, c.id])).id;
    await db.query(`update public.campaign_kits set status = 'ready_for_review' where id = $1`, [kit]);
    await db.query(`update public.campaign_kits set status = 'approved', approved_via = 'clinician', approved_by = $2 where id = $1`, [kit, s.ids.clinicianA]);
    const item = (await one<{ id: string }>(`insert into public.content_items (practice_id, format, topic, engine, body, case_id, kit_id, status, compliance_passed, approved_by, approved_at) values ($1, 'carousel', 'Bonding', 'extractive', '{}', $2, $3, 'approved', true, $4, now()) returning id`, [s.practiceA, c.id, kit, s.ids.clinicianA])).id;
    await revoke(c.id);
    return { c, kit, item };
  }
  const unblock = (who: string, kit: string) => as(user(who), (tx) => tx.query<{ r: { demoted_items: number } }>(`select public.unblock_campaign_kit($1, 'Patient re-consented') as r`, [kit]));

  it("refuses while consent is still withdrawn, and refuses marketing and other practices", async () => {
    const { c, kit } = await blockedKit();
    await expect(unblock(s.ids.clinicianA, kit)).rejects.toThrow(/withdrawn/i);
    await grant(c.id);
    await expect(unblock(s.ids.marketingA, kit)).rejects.toThrow(/clinician or the owner/i);
    await expect(unblock(s.ids.ownerB, kit)).rejects.toThrow(/clinician or the owner/i);
  });

  it("after re-consent, unblocks, returns approved items to draft and the kit to review", async () => {
    const { c, kit, item } = await blockedKit();
    await grant(c.id);
    const r = (await unblock(s.ids.ownerA, kit)).rows[0].r;
    expect(r.demoted_items).toBe(1);
    expect(await one(`select status, approved_by from public.content_items where id = $1`, [item])).toEqual({ status: "draft", approved_by: null });
    expect(await one(`select status, consent_blocked_at, consent_unblocked_by, consent_unblock_note from public.campaign_kits where id = $1`, [kit])).toEqual({
      status: "ready_for_review",
      consent_blocked_at: null,
      consent_unblocked_by: s.ids.ownerA,
      consent_unblock_note: "Patient re-consented",
    });
    await expect(unblock(s.ids.ownerA, kit)).rejects.toThrow(/not blocked/i);
  });
});
