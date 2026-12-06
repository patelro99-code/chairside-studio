import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
const user = (sub: string): Who => ({ role: "authenticated", sub });

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  const cmd = await db.query<{ id: string }>(
    `insert into public.studio_commands (practice_id, user_id, prompt, plan, status) values ($1, $2, 'Implant pack', '{"topic":"Implants"}', 'done') returning id`,
    [s.practiceA, s.ids.ownerA],
  );
  await db.query(
    `insert into public.content_items (practice_id, format, topic, engine, body, origin, command_id, aesthetic, planned_for)
     values ($1, 'carousel', 'Implants', 'library', '{}', 'command', $2, 'vibrant_clinic', now() + interval '1 day')`,
    [s.practiceA, cmd.rows[0].id],
  );
});

describe("studio commands", () => {
  it("are visible to the practice's members only", async () => {
    expect((await as(user(s.ids.marketingA), (tx) => tx.query(`select id from public.studio_commands`))).rows).toHaveLength(1);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.studio_commands`))).rows).toHaveLength(0);
  });

  it("cannot be written by practice users directly", async () => {
    await expect(
      as(user(s.ids.ownerA), (tx) => tx.query(`insert into public.studio_commands (practice_id, prompt) values ($1, 'hello there')`, [s.practiceA])),
    ).rejects.toThrow(/permission denied/);
  });

  it("content items record aesthetic, command and planned slot; unknown aesthetics are rejected", async () => {
    const r = await as(user(s.ids.clinicianA), (tx) => tx.query<{ aesthetic: string; origin: string }>(`select aesthetic, origin from public.content_items where command_id is not null`));
    expect(r.rows).toEqual([{ aesthetic: "vibrant_clinic", origin: "command" }]);
    await expect(
      db.query(`insert into public.content_items (practice_id, format, topic, engine, body, aesthetic) values ($1, 'story', 'xyz', 'library', '{}', 'neon')`, [s.practiceA]),
    ).rejects.toThrow(/aesthetic/);
  });

  it("weekly autopilot defaults off; only owners can switch it on", async () => {
    const r = await db.query<{ autopilot_weekly: boolean }>(`select autopilot_weekly from public.practices where id = $1`, [s.practiceA]);
    expect(r.rows[0].autopilot_weekly).toBe(false);
    const clin = await as(user(s.ids.clinicianA), (tx) => tx.query(`update public.practices set autopilot_weekly = true where id = $1`, [s.practiceA]));
    expect(clin.affectedRows ?? 0).toBe(0);
    const other = await as(user(s.ids.ownerB), (tx) => tx.query(`update public.practices set autopilot_weekly = true where id = $1`, [s.practiceA]));
    expect(other.affectedRows ?? 0).toBe(0);
    await as(user(s.ids.ownerA), (tx) => tx.query(`update public.practices set autopilot_weekly = true where id = $1`, [s.practiceA]));
    const after = await db.query<{ autopilot_weekly: boolean }>(`select autopilot_weekly from public.practices where id = $1`, [s.practiceA]);
    expect(after.rows[0].autopilot_weekly).toBe(true);
  });
});

describe("public pilot requests", () => {
  const ask = (args: unknown[]) =>
    as({ role: "anon" }, (tx) => tx.query<{ ok: boolean }>(`select public.request_pilot_invite($1, $2, $3, $4, $5) as ok`, args));

  it("anyone can request an invitation; the list itself is private", async () => {
    expect((await ask(["Dr Jane Doe", "Smile Clinic", "Jane@Example.co.uk", "Practice owner", "Interested"])).rows[0].ok).toBe(true);
    const row = await db.query<{ email: string; status: string }>(`select email, status from public.pilot_requests`);
    expect(row.rows).toEqual([{ email: "jane@example.co.uk", status: "new" }]);
    await expect(as({ role: "anon" }, (tx) => tx.query(`select * from public.pilot_requests`))).rejects.toThrow(/permission denied/);
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select * from public.pilot_requests`))).rejects.toThrow(/permission denied/);
  });

  it("rejects malformed input and silently de-duplicates repeats", async () => {
    expect((await ask(["J", "Smile Clinic", "jane@example.co.uk", null, null])).rows[0].ok).toBe(false);
    expect((await ask(["Dr Jane", "Smile Clinic", "not-an-email", null, null])).rows[0].ok).toBe(false);
    expect((await ask(["Dr Jane Doe", "Smile Clinic", "JANE@example.co.uk", null, null])).rows[0].ok).toBe(true);
    const n = await db.query<{ n: number }>(`select count(*)::int as n from public.pilot_requests`);
    expect(n.rows[0].n).toBe(1);
  });

  it("clamps long fields", async () => {
    await ask(["A".repeat(500), "B".repeat(500), "long@example.com", "C".repeat(200), "D".repeat(5000)]);
    const r = await db.query<{ n: number; p: number; m: number }>(`select char_length(name) n, char_length(practice_name) p, char_length(message) m from public.pilot_requests where email = 'long@example.com'`);
    expect(r.rows[0]).toEqual({ n: 120, p: 160, m: 1000 });
  });
});
