import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { freshDb } from "./helpers";

const FILE = join(__dirname, "../../../supabase/migrations/20261213001800_cases_polish_video.sql");

describe("migration 1800 is safe to re-run", () => {
  it("applies twice without error and leaves one of everything", async () => {
    const db = await freshDb();
    await db.exec(readFileSync(FILE, "utf8"));
    await db.exec(readFileSync(FILE, "utf8"));
    const r = await db.query<{ triggers: number; policies: number; buckets: number }>(`
      select (select count(*)::int from pg_trigger where tgname in ('media_derivatives_lock','media_assets_retire_derivatives','media_videos_updated')) as triggers,
             (select count(*)::int from pg_policies where tablename in ('media_derivatives','media_videos')) as policies,
             (select count(*)::int from storage.buckets where id = 'clinical-video') as buckets`);
    expect(r.rows[0]).toEqual({ triggers: 3, policies: 2, buckets: 1 });
  }, 30_000); // builds the whole database twice over; slow when every suite runs at once
});

describe("migration 1900 is safe to re-run", () => {
  it("applies twice without error", async () => {
    const db = await freshDb();
    const sql = readFileSync(join(__dirname, "../../../supabase/migrations/20261213001900_campaign_kits_caps.sql"), "utf8");
    await db.exec(sql);
    await db.exec(sql);
    const r = await db.query<{ n: number }>(`select count(*)::int as n from pg_trigger where tgname = 'content_items_kit_check'`);
    expect(r.rows[0].n).toBe(1);
  }, 30_000); // builds the whole database twice over; slow when every suite runs at once
});
