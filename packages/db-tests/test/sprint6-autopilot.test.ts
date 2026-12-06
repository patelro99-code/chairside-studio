import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
const user = (sub: string): Who => ({ role: "authenticated", sub });
const h = (c: string) => c.repeat(64);

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  await db.query(
    `insert into public.practice_watch_folders (practice_id, provider, connection_user_id, folder_id, folder_name, sync_cursor) values ($1, 'dropbox', $2, 'id:abc', '/Chairside Studio - Consented Cases', 'CURSOR-SECRET')`,
    [s.practiceA, s.ids.clinicianA],
  );
  await db.query(`insert into public.autopilot_batches (practice_id, category, source) values ($1, 'implants', 'watch_folder')`, [s.practiceA]);
});

describe("watch folders", () => {
  it("members see their own practice's folder (not internal ids or cursors)", async () => {
    const r = await as(user(s.ids.marketingA), (tx) => tx.query(`select folder_name, provider from public.practice_watch_folders`));
    expect(r.rows).toEqual([{ folder_name: "/Chairside Studio - Consented Cases", provider: "dropbox" }]);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select sync_cursor from public.practice_watch_folders`))).rejects.toThrow(/permission denied/);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select folder_id from public.practice_watch_folders`))).rejects.toThrow(/permission denied/);
    const other = await as(user(s.ids.ownerB), (tx) => tx.query(`select folder_name from public.practice_watch_folders`));
    expect(other.rows).toHaveLength(0);
  });

  it("practice users cannot change the watched folder directly", async () => {
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`update public.practice_watch_folders set folder_id = 'root'`))).rejects.toThrow(/permission denied/);
    await expect(
      as(user(s.ids.ownerB), (tx) => tx.query(`insert into public.practice_watch_folders (practice_id, provider, folder_id, folder_name) values ($1, 'dropbox', '/', 'all')`, [s.practiceB])),
    ).rejects.toThrow(/permission denied/);
  });

  it("each remote file is imported once per practice", async () => {
    await db.query(`insert into public.watch_imports (practice_id, provider, remote_ref_hash, status) values ($1, 'dropbox', $2, 'imported')`, [s.practiceA, h("a")]);
    await expect(db.query(`insert into public.watch_imports (practice_id, provider, remote_ref_hash, status) values ($1, 'dropbox', $2, 'imported')`, [s.practiceA, h("a")])).rejects.toThrow(/duplicate/);
    await db.query(`insert into public.watch_imports (practice_id, provider, remote_ref_hash, status) values ($1, 'dropbox', $2, 'imported')`, [s.practiceB, h("a")]);
    await expect(db.query(`insert into public.watch_imports (practice_id, provider, remote_ref_hash, status) values ($1, 'dropbox', 'short', 'imported')`, [s.practiceA])).rejects.toThrow();
  });
});

describe("autopilot feed and engines", () => {
  it("feed cards are tenant-isolated and read-only to practices", async () => {
    expect((await as(user(s.ids.clinicianA), (tx) => tx.query(`select id from public.autopilot_batches`))).rows).toHaveLength(1);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.autopilot_batches`))).rows).toHaveLength(0);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`update public.autopilot_batches set status = 'approved'`))).rejects.toThrow(/permission denied/);
  });

  it("autopilot mode defaults to one-tap and only accepts known modes", async () => {
    const r = await db.query<{ autopilot_mode: string }>(`select autopilot_mode from public.practices where id = $1`, [s.practiceA]);
    expect(r.rows[0].autopilot_mode).toBe("one_tap");
    await expect(db.query(`update public.practices set autopilot_mode = 'yolo' where id = $1`, [s.practiceA])).rejects.toThrow(/check/);
  });

  it("content items accept the Tier 2 library engine and autopilot origin", async () => {
    await db.query(
      `insert into public.content_items (practice_id, format, topic, engine, body, origin, category) values ($1, 'story', 'Implant care', 'library', '{}', 'autopilot', 'implants')`,
      [s.practiceA],
    );
    await expect(db.query(`insert into public.content_items (practice_id, format, topic, engine, body) values ($1, 'story', 'xyz', 'magic', '{}')`, [s.practiceA])).rejects.toThrow(/engine_check/);
  });
});
