import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, MIGRATIONS_DIR, seedTwoPractices } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
let item: string;
let kit: string;
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  item = (await one<{ id: string }>(`insert into public.content_items (practice_id, format, topic, engine, body) values ($1, 'carousel', 'Bonding', 'extractive', '{}') returning id`, [s.practiceA])).id;
  kit = (await one<{ id: string }>(`insert into public.campaign_kits (practice_id, title, formats) values ($1, 'Team week', '{carousel}') returning id`, [s.practiceA])).id;
  await db.query(`insert into public.practice_brand_profiles (practice_id) values ($1) on conflict do nothing`, [s.practiceA]);
});

describe("theme overrides are audited and validated", () => {
  it("stamps who and when a design's override changed, and only then", async () => {
    await db.query(`update public.content_items set override_theme = true, theme_override = '{"color_primary":"#AA0055"}', theme_override_by = $2 where id = $1`, [item, s.ids.marketingA]);
    const a = await one<{ theme_override_by: string; theme_override_at: string }>(`select theme_override_by, theme_override_at from public.content_items where id = $1`, [item]);
    expect(a.theme_override_by).toBe(s.ids.marketingA);
    expect(a.theme_override_at).toBeTruthy();
    // Unrelated edits don't move the stamp, and can't forge it.
    await db.query(`update public.content_items set topic = 'Bonding 2', theme_override_by = $2 where id = $1`, [item, s.ids.ownerB]);
    const b = await one<{ theme_override_by: string; theme_override_at: string }>(`select theme_override_by, theme_override_at from public.content_items where id = $1`, [item]);
    expect(b).toEqual(a);
    // Clearing the override is itself recorded.
    await db.query(`update public.content_items set override_theme = false, theme_override = null, theme_override_by = $2 where id = $1`, [item, s.ids.ownerA]);
    expect((await one<{ theme_override_by: string }>(`select theme_override_by from public.content_items where id = $1`, [item])).theme_override_by).toBe(s.ids.ownerA);
  });

  it("refuses unknown keys and non-hex colours", async () => {
    await expect(db.query(`update public.content_items set theme_override = '{"footer":"#000000"}' where id = $1`, [item])).rejects.toThrow(/theme_override_valid/);
    await expect(db.query(`update public.content_items set theme_override = '{"color_primary":"red; x"}' where id = $1`, [item])).rejects.toThrow(/theme_override_valid/);
    await expect(db.query(`update public.campaign_kits set theme_override = '{"color_accent":"#12345"}' where id = $1`, [kit])).rejects.toThrow(/theme_override_valid/);
    await db.query(`update public.campaign_kits set theme_override = '{"color_accent":"#123456","heading_font":"Lora"}', theme_override_by = $2 where id = $1`, [kit, s.ids.ownerA]);
    expect(await one(`select theme_override_by from public.campaign_kits where id = $1`, [kit])).toEqual({ theme_override_by: s.ids.ownerA });
  });

  it("never touches the Brand Kit", async () => {
    const before = await one(`select * from public.practice_brand_profiles where practice_id = $1`, [s.practiceA]);
    await db.query(`update public.campaign_kits set theme_override = '{"color_primary":"#000000"}' where id = $1`, [kit]);
    await db.query(`update public.content_items set override_theme = true, theme_override = '{"color_primary":"#000000"}' where id = $1`, [item]);
    expect(await one(`select * from public.practice_brand_profiles where practice_id = $1`, [s.practiceA])).toEqual(before);
  });
});

describe("ops heartbeats", () => {
  it("are invisible to practices and to signed-in founders through the API", async () => {
    await db.query(`insert into public.ops_heartbeats (name, last_ok_at) values ('cloud_poll', now())`);
    await expect(as({ role: "authenticated", sub: s.ids.ownerA }, (tx) => tx.query(`select * from public.ops_heartbeats`))).rejects.toThrow(/permission denied/);
    await expect(as({ role: "authenticated", sub: s.ids.admin }, (tx) => tx.query(`select * from public.ops_heartbeats`))).rejects.toThrow(/permission denied/);
    await expect(as({ role: "anon" }, (tx) => tx.query(`insert into public.ops_heartbeats (name) values ('x1')`))).rejects.toThrow(/permission denied/);
    await expect(db.query(`insert into public.ops_heartbeats (name) values ('Bad Name')`)).rejects.toThrow(/check/);
  });

  it("migration re-applies cleanly", async () => {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, "20261213002000_theme_audit_ops.sql"), "utf8"));
  });
});
