import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
let draftId: string;
let approvedId: string;
const user = (sub: string): Who => ({ role: "authenticated", sub });

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  draftId = (
    await db.query<{ id: string }>(`insert into public.content_items (practice_id, format, topic, engine, body) values ($1, 'social_post', 'Draft one', 'extractive', '{}') returning id`, [s.practiceA])
  ).rows[0].id;
  approvedId = (
    await db.query<{ id: string }>(
      `insert into public.content_items (practice_id, format, topic, engine, body, compliance_passed, status) values ($1, 'carousel', 'Approved one', 'extractive', '{}', true, 'approved') returning id`,
      [s.practiceA],
    )
  ).rows[0].id;
  await db.query(`insert into public.practice_social (practice_id, provider, profile_key_ciphertext, platforms) values ($1, 'ayrshare', 'SEALED', '{instagram}')`, [s.practiceA]);
});

describe("scheduling", () => {
  it("only approved content can be scheduled, for allowed platforms", async () => {
    await expect(
      db.query(`insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider) values ($1, $2, '{instagram}', 'x', now(), 'sandbox')`, [s.practiceA, draftId]),
    ).rejects.toThrow(/only approved content/);
    await expect(
      db.query(`insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider) values ($1, $2, '{myspace}', 'x', now(), 'sandbox')`, [s.practiceA, approvedId]),
    ).rejects.toThrow(/check/);
    // Cross-practice reference is rejected too.
    await expect(
      db.query(`insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider) values ($1, $2, '{instagram}', 'x', now(), 'sandbox')`, [s.practiceB, approvedId]),
    ).rejects.toThrow(/only approved content/);
    await db.query(`insert into public.scheduled_posts (practice_id, content_item_id, platforms, caption, scheduled_for, provider) values ($1, $2, '{instagram,facebook}', 'Hello', now(), 'sandbox')`, [s.practiceA, approvedId]);
  });

  it("posts are visible to the practice only; no direct writes", async () => {
    expect((await as(user(s.ids.marketingA), (tx) => tx.query(`select id from public.scheduled_posts`))).rows).toHaveLength(1);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.scheduled_posts`))).rows).toHaveLength(0);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`update public.scheduled_posts set status = 'published'`))).rejects.toThrow(/permission denied/);
  });

  it("the social profile key is never readable", async () => {
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select profile_key_ciphertext from public.practice_social`))).rejects.toThrow(/permission denied/);
    const r = await as(user(s.ids.ownerA), (tx) => tx.query(`select provider, platforms from public.practice_social`));
    expect(r.rows).toEqual([{ provider: "ayrshare", platforms: ["instagram"] }]);
  });
});

describe("paywall flags", () => {
  const flags = async (who: string, practice: string) =>
    (await as(user(who), (tx) => tx.query<{ f: Record<string, unknown> }>(`select public.workspace_flags($1) as f`, [practice]))).rows[0].f;

  it("hides all billing during the pilot", async () => {
    expect(await flags(s.ids.clinicianA, s.practiceA)).toEqual({ show_billing: false, access: "full", billing_state: null, pro: false });
  });

  it("founder triggers the paywall; practice sees paywall access only", async () => {
    await db.query(`select billing.transition($1, 'conversion_required', 'founder', $2, 'day 30', true)`, [s.practiceA, s.ids.admin]);
    expect(await flags(s.ids.ownerA, s.practiceA)).toEqual({ show_billing: true, access: "paywall", billing_state: "conversion_required", pro: false });
    await expect(flags(s.ids.ownerB, s.practiceA)).rejects.toThrow(/not a member/);
  });

  it("stripe webhook moves to paid; stripe events are service-role only", async () => {
    await db.query(`select billing.transition($1, 'paid_active', 'stripe_webhook', null, 'checkout.session.completed')`, [s.practiceA]);
    expect(await flags(s.ids.ownerA, s.practiceA)).toMatchObject({ access: "full", billing_state: "paid_active" });
    await db.query(`insert into billing.stripe_events (id, type, practice_id) values ('evt_1', 'checkout.session.completed', $1)`, [s.practiceA]);
    await expect(db.query(`insert into billing.stripe_events (id, type) values ('evt_1', 'dup')`)).rejects.toThrow(/duplicate/);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select * from billing.stripe_events`))).rejects.toThrow(/permission denied/);
  });

  it("a practice can't be moved to paid by the founder or itself", async () => {
    await db.query(`select billing.transition($1, 'conversion_required', 'founder', $2, null, true)`, [s.practiceB, s.ids.admin]);
    await expect(db.query(`select billing.transition($1, 'paid_active', 'founder')`, [s.practiceB])).rejects.toThrow();
    await expect(db.query(`select billing.transition($1, 'paid_active', 'practice')`, [s.practiceB])).rejects.toThrow();
  });
});
