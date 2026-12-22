import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

export const MIGRATIONS_DIR = join(import.meta.dirname, "../../../supabase/migrations");

export type Who = { role: "anon" | "authenticated" | "service_role"; sub?: string };

/** Fresh in-memory database with the Supabase shim and every migration applied. */
export async function freshDb(): Promise<PGlite> {
  // Rehearsal: run everything on a restored backup instead of an empty database (see e2e/README.md).
  if (process.env.ARC_BACKUP) {
    const { migrationFiles, NEW_FROM, restore, sqlOf } = await import("../e2e/restore");
    const copy = await restore(JSON.parse(readFileSync(process.env.ARC_BACKUP, "utf8")));
    for (const f of migrationFiles().filter((x) => x >= NEW_FROM)) await copy.exec(sqlOf(f));
    return copy;
  }
  const db = new PGlite({ extensions: { vector } });
  await db.exec(readFileSync(join(import.meta.dirname, "supabase-shim.sql"), "utf8"));
  for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith(".sql")).sort()) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
    } catch (err) {
      throw new Error(`Migration ${f} failed: ${(err as Error).message}`);
    }
  }
  return db;
}

/** Run as an API role with Supabase-style JWT claims, like PostgREST does. */
export function asRole(db: PGlite) {
  return async function as<T>(who: Who, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => {
      const claims = JSON.stringify({ role: who.role, ...(who.sub ? { sub: who.sub } : {}) });
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
      await tx.exec(`set local role ${who.role}`);
      return fn(tx);
    });
  };
}

/** Create auth users, a super-admin, and two practices with an owner each. */
export async function seedTwoPractices(db: PGlite) {
  const ids = {
    admin: "00000000-0000-4000-8000-000000000001",
    ownerA: "00000000-0000-4000-8000-0000000000a1",
    clinicianA: "00000000-0000-4000-8000-0000000000a2",
    marketingA: "00000000-0000-4000-8000-0000000000a3",
    ownerB: "00000000-0000-4000-8000-0000000000b1",
  };
  for (const [name, id] of Object.entries(ids)) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${name}@test.local`]);
  }
  await db.query(`insert into public.platform_admins (user_id) values ($1)`, [ids.admin]);
  const a = await db.query<{ id: string }>(`insert into public.practices (name, slug) values ('Alpha', 'alpha') returning id`);
  const b = await db.query<{ id: string }>(`insert into public.practices (name, slug) values ('Beta', 'beta') returning id`);
  const practiceA = a.rows[0].id;
  const practiceB = b.rows[0].id;
  await db.query(
    `insert into public.practice_members (practice_id, user_id, role) values
      ($1, $2, 'owner'), ($1, $3, 'clinician'), ($1, $4, 'marketing'), ($5, $6, 'owner')`,
    [practiceA, ids.ownerA, ids.clinicianA, ids.marketingA, practiceB, ids.ownerB],
  );
  return { ids, practiceA, practiceB };
}

export function vec(seed: number): string {
  const v = Array.from({ length: 1024 }, (_, i) => Math.sin(seed * 31 + i));
  const norm = Math.hypot(...v);
  return `[${v.map((x) => (x / norm).toFixed(6)).join(",")}]`;
}

const FRESH = () => [{ method: "password", timestamp: Math.floor(Date.now() / 1000) }];

/** Run one statement as a signed-in person. `fresh` adds the "just entered my password" claim Supabase puts in the token. */
export async function asPerson<T = Record<string, unknown>>(db: PGlite, sub: string, sql: string, params: unknown[] = [], opts: { fresh?: boolean; loggedInAt?: number } = {}): Promise<T[]> {
  return db.transaction(async (tx) => {
    const amr = opts.loggedInAt ? [{ method: "password", timestamp: opts.loggedInAt }] : opts.fresh ? FRESH() : [];
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: "authenticated", sub, amr })]);
    await tx.exec(`set local role authenticated`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

export interface DraftOpts {
  practice: string;
  format?: string;
  caseId?: string | null;
  kitId?: string | null;
  caption?: string;
  rating?: "green" | "amber" | "red" | null;
  signoff?: string[];
  passed?: boolean;
  media?: string[];
}

/** A design the way the app saves it: a draft with a completed check for the practice's country. */
export async function draftItem(db: PGlite, o: DraftOpts): Promise<string> {
  const region = (await db.query<{ region: string }>(`select region from public.practices where id = $1`, [o.practice])).rows[0].region;
  const compliance = o.rating === null ? {} : { region, rating: o.rating ?? "green", signoff: o.signoff ?? [], disclosures: [], findings: [] };
  const r = await db.query<{ id: string }>(
    `insert into public.content_items (practice_id, format, topic, engine, body, case_id, kit_id, compliance, compliance_passed, region, media_asset_ids)
     values ($1, $2, 'Bonding', 'extractive', $3, $4, $5, $6, $7, $8, $9) returning id`,
    [o.practice, o.format ?? "carousel", JSON.stringify({ caption: o.caption ?? "c" }), o.caseId ?? null, o.kitId ?? null, JSON.stringify(compliance), o.passed ?? true, region, o.media ?? []],
  );
  return r.rows[0].id;
}

export async function approvedItem(db: PGlite, by: string, o: DraftOpts): Promise<string> {
  const id = await draftItem(db, o);
  await asPerson(db, by, `select public.approve_content_item($1)`, [id]);
  return id;
}
