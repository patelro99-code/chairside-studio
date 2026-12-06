import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
let linkA: string;
const user = (sub: string): Who => ({ role: "authenticated", sub });
const hash = "a".repeat(64);

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  await db.query(
    `insert into public.content_items (practice_id, format, topic, engine, body) values ($1, 'social_post', 'Implant healing', 'extractive', '{}')`,
    [s.practiceA],
  );
  linkA = (
    await db.query<{ id: string }>(`insert into public.short_links (practice_id, slug, destination) values ($1, 'abc2345', 'https://alpha.test/aftercare') returning id`, [s.practiceA])
  ).rows[0].id;
  await db.query(`insert into public.short_links (practice_id, slug, destination, disabled_at) values ($1, 'zzz2345', 'https://beta.test', now())`, [s.practiceB]);
});

describe("content RLS", () => {
  it("members see only their practice's content and links", async () => {
    const a = await as(user(s.ids.marketingA), (tx) => tx.query(`select topic from public.content_items`));
    expect(a.rows).toHaveLength(1);
    const b = await as(user(s.ids.ownerB), (tx) => tx.query(`select topic from public.content_items`));
    expect(b.rows).toHaveLength(0);
    const links = await as(user(s.ids.ownerB), (tx) => tx.query<{ slug: string }>(`select slug from public.short_links`));
    expect(links.rows.map((r) => r.slug)).toEqual(["zzz2345"]);
  });

  it("practice users cannot write content or links directly", async () => {
    await expect(
      as(user(s.ids.ownerA), (tx) => tx.query(`insert into public.content_items (practice_id, format, topic, engine, body) values ($1, 'story', 'xyz', 'extractive', '{}')`, [s.practiceA])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(user(s.ids.ownerA), (tx) => tx.query(`update public.short_links set destination = 'https://evil.test' where id = $1`, [linkA])),
    ).rejects.toThrow(/permission denied/);
  });

  it("approval requires a passed compliance check", async () => {
    await expect(db.query(`update public.content_items set status = 'approved' where practice_id = $1`, [s.practiceA])).rejects.toThrow(/approved_needs_pass/);
  });

  it("only owners manage the clinician register; GDC number format enforced", async () => {
    await as(user(s.ids.ownerA), (tx) =>
      tx.query(`insert into public.practice_clinicians (practice_id, display_name, registration_number) values ($1, 'Dr A', '123456')`, [s.practiceA]),
    );
    await expect(
      as(user(s.ids.clinicianA), (tx) => tx.query(`insert into public.practice_clinicians (practice_id, display_name) values ($1, 'Dr C')`, [s.practiceA])),
    ).rejects.toThrow(/row-level security/);
    await expect(
      as(user(s.ids.ownerB), (tx) => tx.query(`insert into public.practice_clinicians (practice_id, display_name) values ($1, 'Dr X')`, [s.practiceA])),
    ).rejects.toThrow(/row-level security/);
    await expect(db.query(`insert into public.practice_clinicians (practice_id, display_name, registration_number) values ($1, 'Dr Z', 'GDC12')`, [s.practiceA])).rejects.toThrow();
  });
});

describe("public short-link resolution", () => {
  it("anon resolves a link and records a pseudonymous event", async () => {
    const r = await as({ role: "anon" }, (tx) =>
      tx.query<{ d: string }>(`select public.resolve_short_link('abc2345', 'qr', 'mobile', 'Instagram.com', 'GB', $1) as d`, [hash]),
    );
    expect(r.rows[0].d).toBe("https://alpha.test/aftercare");
    const ev = await db.query<{ channel: string; device: string; referrer_host: string; country: string; practice_id: string }>(
      `select channel, device, referrer_host, country, practice_id from public.link_events`,
    );
    expect(ev.rows).toEqual([{ channel: "qr", device: "mobile", referrer_host: "instagram.com", country: "GB", practice_id: s.practiceA }]);
  });

  it("clamps hostile input and ignores disabled or malformed slugs", async () => {
    await as({ role: "anon" }, (tx) => tx.query(`select public.resolve_short_link('abc2345', 'x', 'toaster', '', 'gbr', 'not-a-hash')`));
    const ev = await db.query<{ channel: string; device: string; country: string | null; visitor_hash: string | null }>(
      `select channel, device, country, visitor_hash from public.link_events order by id desc limit 1`,
    );
    expect(ev.rows[0]).toEqual({ channel: "link", device: "unknown", country: null, visitor_hash: null });
    const dis = await as({ role: "anon" }, (tx) => tx.query<{ d: string | null }>(`select public.resolve_short_link('zzz2345', 'link', 'mobile', null, null, null) as d`));
    expect(dis.rows[0].d).toBeNull();
    const bad = await as({ role: "anon" }, (tx) => tx.query<{ d: string | null }>(`select public.resolve_short_link('''; drop table x; --', 'link', 'mobile', null, null, null) as d`));
    expect(bad.rows[0].d).toBeNull();
  });

  it("anon cannot read links or events directly", async () => {
    await expect(as({ role: "anon" }, (tx) => tx.query(`select * from public.short_links`))).rejects.toThrow(/permission denied/);
    await expect(as({ role: "anon" }, (tx) => tx.query(`select * from public.link_events`))).rejects.toThrow(/permission denied/);
  });

  it("events are visible to the owning practice only", async () => {
    const a = await as(user(s.ids.marketingA), (tx) => tx.query(`select id from public.link_events`));
    expect(a.rows.length).toBe(2);
    const b = await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.link_events`));
    expect(b.rows).toHaveLength(0);
  });
});
