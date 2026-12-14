/** Filters and AI edits only on non-clinical photos; generated videos only from non-clinical photos. */
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { freshDb, seedTwoPractices } from "./helpers";

let db: PGlite;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
const one = async <T>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0];

async function asset(kind = "other", extra = "") {
  return (await one<{ id: string }>(`insert into public.media_assets (practice_id, source, original_path, status, sha256, kind ${extra ? ", " + extra.split("=")[0] : ""}) values ($1, 'upload', 'x', 'ready', md5(random()::text) || md5(random()::text), $2 ${extra ? ", " + extra.split("=")[1] : ""}) returning id`, [s.practiceA, kind])).id;
}
const derive = (assetId: string, kind = "styled") =>
  db.query(`insert into public.media_derivatives (practice_id, asset_id, kind, storage_path, recipe) values ($1, $2, $3, 'p', '{}') returning id`, [s.practiceA, assetId, kind]);

beforeAll(async () => {
  db = await freshDb();
  s = await seedTwoPractices(db);
});

describe("media editing", () => {
  it("allows looks and AI edits on team/practice photos", async () => {
    const a = await asset("other");
    await derive(a, "styled");
    await derive(a, "ai_edit");
  });

  it("refuses them on clinical kinds and locked photos", async () => {
    for (const k of ["intraoral", "smile", "extraoral", "radiograph"]) await expect(derive(await asset(k))).rejects.toThrow(/only be cropped/);
    const locked = await asset("other", "clinical_lock=true");
    await expect(derive(locked, "ai_edit")).rejects.toThrow(/can only be (cropped|framed)/);
  });

  it("retires looks when a photo joins a clinical case or is locked", async () => {
    const a = await asset("other");
    await derive(a, "styled");
    await db.query(`insert into public.clinical_cases (practice_id, case_type, other_asset_ids) values ($1, 'bonding', $2)`, [s.practiceA, [a]]);
    expect((await one<{ n: number }>(`select count(*)::int n from public.media_derivatives where asset_id = $1 and superseded_at is null`, [a])).n).toBe(0);
    await expect(derive(a)).rejects.toThrow(/only be cropped/);
    const b = await asset("other");
    await derive(b, "ai_edit");
    await db.query(`update public.media_assets set clinical_lock = true where id = $1`, [b]);
    expect((await one<{ n: number }>(`select count(*)::int n from public.media_derivatives where asset_id = $1 and superseded_at is null`, [b])).n).toBe(0);
  });

  it("only animates non-clinical photos", async () => {
    const ok = await asset("other");
    await db.query(`insert into public.generated_media (practice_id, kind, provider, from_asset_id) values ($1, 'video', 'runway', $2)`, [s.practiceA, ok]);
    const clinical = await asset("smile");
    await expect(db.query(`insert into public.generated_media (practice_id, kind, provider, from_asset_id) values ($1, 'video', 'runway', $2)`, [s.practiceA, clinical])).rejects.toThrow(/can't be animated/);
  });
});
