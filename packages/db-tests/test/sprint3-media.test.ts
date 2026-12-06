import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
let standardA: string;
let vaultA: string;
let patientA: string;
const user = (sub: string): Who => ({ role: "authenticated", sub });

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  // Server (service role) writes everything below.
  await db.query(
    `insert into public.practice_vault (practice_id, enabled, wrapped_kek, mk_fingerprint, mk_source, enabled_at)
     values ($1, true, 'WRAPPED-KEK', 'fp', 'sandbox', now())`,
    [s.practiceA],
  );
  patientA = (
    await db.query<{ id: string }>(
      `insert into public.vault_patients (practice_id, ref_hash, label, wrapped_dek, kek_fingerprint)
       values ($1, 'h1', 'Patient 0001', 'WRAPPED-DEK', 'fp') returning id`,
      [s.practiceA],
    )
  ).rows[0].id;
  standardA = (
    await db.query<{ id: string }>(
      `insert into public.media_assets (practice_id, source, original_path, edited_path, status, sha256)
       values ($1, 'upload', $2, $3, 'ready', 'sha-a') returning id`,
      [s.practiceA, `${s.practiceA}/a.jpg`, `${s.practiceA}/a-edit.jpg`],
    )
  ).rows[0].id;
  vaultA = (
    await db.query<{ id: string }>(
      `insert into public.media_assets (practice_id, source, bucket, vault_patient_id, original_path, status, anonymisation_status)
       values ($1, 'upload', 'clinical-vault', $2, $3, 'ready', 'identifiable') returning id`,
      [s.practiceA, patientA, `${s.practiceA}/${patientA}/v.bin`],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.media_connections (practice_id, user_id, provider, token_ciphertext) values ($1, $2, 'dropbox', 'CIPHERTEXT')`,
    [s.practiceA, s.ids.clinicianA],
  );
});

describe("media RLS", () => {
  it("members see their practice's standard media; other practices see nothing", async () => {
    const mk = await as(user(s.ids.marketingA), (tx) => tx.query<{ id: string }>(`select id from public.media_assets`));
    expect(mk.rows.map((r) => r.id)).toEqual([standardA]);
    const other = await as(user(s.ids.ownerB), (tx) => tx.query(`select id from public.media_assets`));
    expect(other.rows).toHaveLength(0);
  });

  it("vault assets are visible only to owners and clinicians", async () => {
    const clin = await as(user(s.ids.clinicianA), (tx) => tx.query<{ id: string }>(`select id from public.media_assets order by bucket`));
    expect(clin.rows.map((r) => r.id).sort()).toEqual([standardA, vaultA].sort());
  });

  it("practice users cannot insert media rows or change processing columns", async () => {
    await expect(
      as(user(s.ids.ownerA), (tx) => tx.query(`insert into public.media_assets (practice_id, source) values ($1, 'upload')`, [s.practiceA])),
    ).rejects.toThrow();
    await expect(
      as(user(s.ids.ownerA), (tx) => tx.query(`update public.media_assets set anonymisation_status = 'confirmed' where id = $1`, [standardA])),
    ).rejects.toThrow(/permission denied/);
    await as(user(s.ids.clinicianA), (tx) => tx.query(`update public.media_assets set title = 'UR6 implant' where id = $1`, [standardA]));
    const r = await db.query<{ title: string }>(`select title from public.media_assets where id = $1`, [standardA]);
    expect(r.rows[0].title).toBe("UR6 implant");
  });

  it("marketing can't relabel clinical media", async () => {
    const res = await as(user(s.ids.marketingA), (tx) => tx.query(`update public.media_assets set title = 'x' where id = $1`, [standardA]));
    expect(res.affectedRows).toBe(0);
  });

  it("only owners and clinicians confirm anonymisation", async () => {
    await expect(as(user(s.ids.marketingA), (tx) => tx.query(`select public.confirm_anonymisation($1)`, [standardA]))).rejects.toThrow(/owners and clinicians/);
    await as(user(s.ids.clinicianA), (tx) => tx.query(`select public.confirm_anonymisation($1)`, [standardA]));
    const r = await db.query<{ anonymisation_status: string; anonymised_by: string }>(
      `select anonymisation_status, anonymised_by from public.media_assets where id = $1`,
      [standardA],
    );
    expect(r.rows[0]).toEqual({ anonymisation_status: "confirmed", anonymised_by: s.ids.clinicianA });
  });

  it("identifiable photos can only live in the vault", async () => {
    await expect(
      db.query(`insert into public.media_assets (practice_id, source, anonymisation_status) values ($1, 'upload', 'identifiable')`, [s.practiceA]),
    ).rejects.toThrow(/identifiable_only_in_vault/);
  });
});

describe("key material is never exposed", () => {
  it("wrapped KEKs, DEKs and OAuth tokens are not selectable by API roles", async () => {
    for (const sql of [
      `select wrapped_kek from public.practice_vault`,
      `select wrapped_dek from public.vault_patients`,
      `select token_ciphertext from public.media_connections`,
      `select * from public.vault_patients`,
    ]) {
      await expect(as(user(s.ids.ownerA), (tx) => tx.query(sql))).rejects.toThrow(/permission denied/);
    }
    const ok = await as(user(s.ids.ownerA), (tx) => tx.query(`select label from public.vault_patients`));
    expect(ok.rows).toEqual([{ label: "Patient 0001" }]);
  });

  it("connections are private to the user who connected them", async () => {
    const mine = await as(user(s.ids.clinicianA), (tx) => tx.query(`select provider from public.media_connections`));
    expect(mine.rows).toHaveLength(1);
    const owner = await as(user(s.ids.ownerA), (tx) => tx.query(`select provider from public.media_connections`));
    expect(owner.rows).toHaveLength(0);
  });

  it("marketing can't see vault patients", async () => {
    const r = await as(user(s.ids.marketingA), (tx) => tx.query(`select label from public.vault_patients`));
    expect(r.rows).toHaveLength(0);
  });
});

describe("crypto-shredding", () => {
  it("clinicians cannot shred; owners can, and the DEK is destroyed", async () => {
    await expect(as(user(s.ids.clinicianA), (tx) => tx.query(`select public.shred_vault_patient($1)`, [patientA]))).rejects.toThrow(/only practice owners/);
    await expect(as(user(s.ids.ownerB), (tx) => tx.query(`select public.shred_vault_patient($1)`, [patientA]))).rejects.toThrow(/only practice owners/);
    const res = await as(user(s.ids.ownerA), (tx) => tx.query<{ p: string[] }>(`select public.shred_vault_patient($1) as p`, [patientA]));
    expect(res.rows[0].p).toEqual([`${s.practiceA}/${patientA}/v.bin`]);
    const p = await db.query<{ wrapped_dek: string | null; label: string }>(`select wrapped_dek, label from public.vault_patients where id = $1`, [patientA]);
    expect(p.rows[0]).toEqual({ wrapped_dek: null, label: "shredded" });
    const a = await db.query<{ status: string; original_path: string | null }>(`select status, original_path from public.media_assets where id = $1`, [vaultA]);
    expect(a.rows[0]).toEqual({ status: "shredded", original_path: null });
    await expect(as(user(s.ids.ownerA), (tx) => tx.query(`select public.shred_vault_patient($1)`, [patientA]))).rejects.toThrow(/already shredded/);
  });

  it("shredding is audited without recording key material", async () => {
    const r = await db.query<{ changed: string[] }>(
      `select changed_fields as changed from audit.log where table_name = 'public.vault_patients' and action = 'UPDATE' order by id desc limit 1`,
    );
    expect(r.rows[0].changed).toContain("wrapped_dek");
    const raw = await db.query<{ t: string }>(`select row_to_json(l)::text as t from audit.log l where table_name = 'public.vault_patients'`);
    expect(raw.rows.some((x) => x.t.includes("WRAPPED-DEK"))).toBe(false);
  });
});
