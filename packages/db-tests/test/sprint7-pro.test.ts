import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
let itemA: string;
const user = (sub: string): Who => ({ role: "authenticated", sub });
const flags = async (who: string, practice: string) =>
  (await as(user(who), (tx) => tx.query<{ f: Record<string, unknown> }>(`select public.workspace_flags($1) as f`, [practice]))).rows[0].f;

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  itemA = (await db.query<{ id: string }>(`insert into public.content_items (practice_id, format, topic, engine, body) values ($1, 'carousel', 'Implants', 'library', '{}') returning id`, [s.practiceA])).rows[0].id;
  await db.query(`insert into public.editor_connections (practice_id, user_id, provider, token_ciphertext) values ($1, $2, 'canva', 'SEALED')`, [s.practiceA, s.ids.marketingA]);
  await db.query(`insert into public.content_item_edits (practice_id, item_id, provider, edit_url) values ($1, $2, 'canva', 'https://www.canva.com/design/x/edit')`, [s.practiceA, itemA]);
});

describe("Studio Pro entitlement", () => {
  it("defaults to the standard plan and reveals no price, only a feature flag", async () => {
    const f = await flags(s.ids.ownerA, s.practiceA);
    expect(f).toEqual({ show_billing: false, access: "full", billing_state: "trial_active", pro: false, trial_ends_at: expect.any(String), price: null });
    expect(JSON.stringify(f)).not.toMatch(/pence|£|amount/i);
  });

  it("only the server can grant Pro; practices see the flag change", async () => {
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`update billing.practice_billing set plan = 'studio_pro' where practice_id = $1`, [s.practiceA]))).rejects.toThrow(/permission denied/);
    await db.query(`update billing.practice_billing set plan = 'studio_pro', plan_changed_at = now() where practice_id = $1`, [s.practiceA]);
    expect((await flags(s.ids.clinicianA, s.practiceA)).pro).toBe(true);
    expect((await flags(s.ids.ownerB, s.practiceB)).pro).toBe(false);
    await expect(db.query(`update billing.practice_billing set plan = 'platinum' where practice_id = $1`, [s.practiceA])).rejects.toThrow(/check/);
  });
});

describe("external editors", () => {
  it("editor tokens are private to the user and never selectable", async () => {
    await expect(as(user(s.ids.marketingA), (tx) => tx.query(`select token_ciphertext from public.editor_connections`))).rejects.toThrow(/permission denied/);
    expect((await as(user(s.ids.marketingA), (tx) => tx.query(`select provider from public.editor_connections`))).rows).toEqual([{ provider: "canva" }]);
    expect((await as(user(s.ids.ownerA), (tx) => tx.query(`select provider from public.editor_connections`))).rows).toHaveLength(0);
  });

  it("edit history is visible to the practice only and written by the server", async () => {
    expect((await as(user(s.ids.clinicianA), (tx) => tx.query(`select id from public.content_item_edits`))).rows).toHaveLength(1);
    expect((await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.content_item_edits`))).rows).toHaveLength(0);
    await expect(
      as(user(s.ids.ownerA), (tx) => tx.query(`insert into public.content_item_edits (practice_id, item_id, provider) values ($1, $2, 'studio')`, [s.practiceA, itemA])),
    ).rejects.toThrow(/permission denied/);
    await expect(db.query(`insert into public.content_item_edits (practice_id, item_id, provider, edit_url) values ($1, $2, 'canva', 'javascript:alert(1)')`, [s.practiceA, itemA])).rejects.toThrow(/check/);
  });

  it("externally edited designs start unconfirmed and record the editor", async () => {
    await db.query(`update public.content_items set edited_export_paths = '{a/1.png}', edited_via = 'canva' where id = $1`, [itemA]);
    const r = await as(user(s.ids.clinicianA), (tx) => tx.query<{ edited_via: string; edited_disclosure_confirmed: boolean }>(`select edited_via, edited_disclosure_confirmed from public.content_items where id = $1`, [itemA]));
    expect(r.rows[0]).toEqual({ edited_via: "canva", edited_disclosure_confirmed: false });
  });
});
