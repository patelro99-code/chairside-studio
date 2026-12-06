import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

export const MIGRATIONS_DIR = join(import.meta.dirname, "../../../supabase/migrations");

export type Who = { role: "anon" | "authenticated" | "service_role"; sub?: string };

/** Fresh in-memory database with the Supabase shim and every migration applied. */
export async function freshDb(): Promise<PGlite> {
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
