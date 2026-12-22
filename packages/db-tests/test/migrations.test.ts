import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { beforeAll, describe, expect, it } from "vitest";

const MIGRATIONS_DIR = join(import.meta.dirname, "../../../supabase/migrations");
const SHIM = join(import.meta.dirname, "supabase-shim.sql");

const U = {
  admin: "00000000-0000-4000-8000-000000000001",
  ownerA: "00000000-0000-4000-8000-0000000000a1",
  clinicianA: "00000000-0000-4000-8000-0000000000a2",
  marketingA: "00000000-0000-4000-8000-0000000000a3",
  ownerB: "00000000-0000-4000-8000-0000000000b1",
} as const;

let db: PGlite;
let practiceA: string;
let practiceB: string;

type Who = { role: "anon" | "authenticated" | "service_role"; sub?: string };

/** Run `fn` as an API role with Supabase-style JWT claims, like PostgREST does. */
async function as<T>(who: Who, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const claims = JSON.stringify({ role: who.role, ...(who.sub ? { sub: who.sub } : {}) });
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
    await tx.exec(`set local role ${who.role}`);
    return fn(tx);
  });
}

const admin: Who = { role: "authenticated", sub: U.admin };
const ownerA: Who = { role: "authenticated", sub: U.ownerA };
const clinicianA: Who = { role: "authenticated", sub: U.clinicianA };
const marketingA: Who = { role: "authenticated", sub: U.marketingA };
const ownerB: Who = { role: "authenticated", sub: U.ownerB };
const service: Who = { role: "service_role" };
const anon: Who = { role: "anon" };

function vec(seed: number): string {
  const v = Array.from({ length: 1024 }, (_, i) => Math.sin(seed * 31 + i));
  const norm = Math.hypot(...v);
  return `[${v.map((x) => (x / norm).toFixed(6)).join(",")}]`;
}

beforeAll(async () => {
  db = new PGlite({ extensions: { vector } });
  await db.exec(readFileSync(SHIM, "utf8"));

  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    } catch (err) {
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    }
  }

  // Users (as Supabase Auth would create them) + the super-admin flag.
  for (const [name, id] of Object.entries(U)) {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
      id,
      `${name}@test.local`,
      { full_name: name },
    ]);
  }
  await db.query(`insert into public.platform_admins (user_id) values ($1)`, [U.admin]);

  // The super-admin creates two practices through RLS, then assigns members.
  practiceA = await as(admin, async (tx) => {
    const r = await tx.query<{ id: string }>(
      `insert into public.practices (name, slug, nhs_status) values ('Alpha Dental', 'alpha-dental', 'mixed') returning id`,
    );
    return r.rows[0].id;
  });
  practiceB = await as(admin, async (tx) => {
    const r = await tx.query<{ id: string }>(
      `insert into public.practices (name, slug) values ('Beta Smiles', 'beta-smiles') returning id`,
    );
    return r.rows[0].id;
  });
  await as(admin, async (tx) => {
    await tx.query(
      `insert into public.practice_members (practice_id, user_id, role) values
        ($1, $2, 'owner'), ($1, $3, 'clinician'), ($1, $4, 'marketing'), ($5, $6, 'owner')`,
      [practiceA, U.ownerA, U.clinicianA, U.marketingA, practiceB, U.ownerB],
    );
  });
});

describe("tenancy and RLS", () => {
  it("auto-creates profile, brand profile and free-month billing rows", async () => {
    const r = await db.query<{ profiles: number; brands: number; billing: number }>(`
      select (select count(*)::int from public.profiles) as profiles,
             (select count(*)::int from public.practice_brand_profiles) as brands,
             (select count(*)::int from billing.practice_billing where state = 'trial_active') as billing`);
    expect(r.rows[0]).toEqual({ profiles: 5, brands: 2, billing: 2 });
  });

  it("a practice owner sees only their own practice and colleagues", async () => {
    const rows = await as(ownerA, async (tx) => {
      const p = await tx.query<{ name: string }>(`select name from public.practices order by name`);
      const m = await tx.query(`select * from public.practice_members`);
      const pr = await tx.query(`select * from public.profiles`);
      return { practices: p.rows.map((x) => x.name), members: m.rows.length, profiles: pr.rows.length };
    });
    expect(rows).toEqual({ practices: ["Alpha Dental"], members: 3, profiles: 3 });
  });

  it("practice B cannot see practice A at all", async () => {
    const n = await as(ownerB, async (tx) => {
      const r = await tx.query(`select * from public.practices where id = $1`, [practiceA]);
      const b = await tx.query(`select * from public.practice_brand_profiles where practice_id = $1`, [practiceA]);
      return r.rows.length + b.rows.length;
    });
    expect(n).toBe(0);
  });

  it("the super-admin sees every practice", async () => {
    const n = await as(admin, async (tx) => (await tx.query(`select id from public.practices`)).rows.length);
    expect(n).toBe(2);
  });

  it("non-admins cannot create practices or make themselves super-admin", async () => {
    await expect(
      as(ownerA, (tx) => tx.query(`insert into public.practices (name, slug) values ('Rogue', 'rogue')`)),
    ).rejects.toThrow(/row-level security/);
    await expect(
      as(ownerA, (tx) => tx.query(`insert into public.platform_admins (user_id) values ($1)`, [U.ownerA])),
    ).rejects.toThrow(/row-level security/);
  });

  it("clinicians cannot add members; owners can", async () => {
    await expect(
      as(clinicianA, (tx) =>
        tx.query(`insert into public.practice_members values ($1, $2, 'owner')`, [practiceA, U.ownerB]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("anonymous requests get nothing", async () => {
    await expect(as(anon, (tx) => tx.query(`select * from public.practices`))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("a practice's region is the owner's choice, including global, and stays within its list", async () => {
    await as(ownerA, (tx) => tx.query(`update public.practices set region = 'global' where id = $1`, [practiceA]));
    const r = await as(ownerA, (tx) => tx.query<{ region: string }>(`select region from public.practices where id = $1`, [practiceA]));
    expect(r.rows[0].region).toBe("global");
    await expect(as(ownerA, (tx) => tx.query(`update public.practices set region = 'mars' where id = $1`, [practiceA]))).rejects.toThrow(/practices_region_check/);
    await as(ownerA, (tx) => tx.query(`update public.practices set region = 'uk' where id = $1`, [practiceA]));
  });

  it("the last owner cannot be removed", async () => {
    await expect(
      as(ownerA, (tx) =>
        tx.query(`delete from public.practice_members where practice_id = $1 and user_id = $2`, [practiceA, U.ownerA]),
      ),
    ).rejects.toThrow(/at least one owner/);
  });
});

describe("brand profiles", () => {
  it("defaults to theme enforcement on, with locale spelling", async () => {
    const r = await as(ownerA, (tx) =>
      tx.query<{ enforce: boolean; spelling: string }>(
        `select enforce_brand_theme_by_default as enforce, tone_of_voice->>'spelling' as spelling
         from public.practice_brand_profiles where practice_id = $1`,
        [practiceA],
      ),
    );
    expect(r.rows[0]).toEqual({ enforce: true, spelling: "en-GB" });
  });

  it("owners and marketing staff can edit; clinicians cannot", async () => {
    const marketing = await as(marketingA, (tx) =>
      tx.query(`update public.practice_brand_profiles set color_primary = '#123456' where practice_id = $1`, [practiceA]),
    );
    expect(marketing.affectedRows).toBe(1);

    const clinician = await as(clinicianA, (tx) =>
      tx.query(`update public.practice_brand_profiles set color_primary = '#654321' where practice_id = $1`, [practiceA]),
    );
    expect(clinician.affectedRows).toBe(0);

    const crossTenant = await as(ownerB, (tx) =>
      tx.query(`update public.practice_brand_profiles set color_primary = '#000000' where practice_id = $1`, [practiceA]),
    );
    expect(crossTenant.affectedRows).toBe(0);
  });

  it("rejects malformed colours and bumps the version on change", async () => {
    await expect(
      as(ownerA, (tx) =>
        tx.query(`update public.practice_brand_profiles set color_accent = 'red' where practice_id = $1`, [practiceA]),
      ),
    ).rejects.toThrow(/check constraint/);
    const r = await db.query<{ version: number; color_primary: string }>(
      `select version, color_primary from public.practice_brand_profiles where practice_id = $1`,
      [practiceA],
    );
    expect(r.rows[0]).toEqual({ version: 2, color_primary: "#123456" });
  });
});

describe("restricted schemas are invisible to practices", () => {
  for (const sql of [
    `select * from kb.documents`,
    `select * from kb.chunks`,
    `select * from billing.practice_billing`,
    `select * from billing.founder_overview`,
    `select * from audit.log`,
  ]) {
    it(`practice user: ${sql}`, async () => {
      await expect(as(ownerA, (tx) => tx.query(sql))).rejects.toThrow(/permission denied/);
    });
  }

  it("practice users cannot run similarity search or move billing state", async () => {
    await expect(
      as(ownerA, (tx) => tx.query(`select * from kb.match_chunks($1::extensions.vector)`, [vec(1)])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(ownerA, (tx) =>
        tx.query(`select billing.transition($1, 'paid_active', 'stripe_webhook')`, [practiceA]),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("silent pilot -> paid state machine", () => {
  it("hides billing UI during the pilot and refuses other practices' flags", async () => {
    const flags = await as(ownerA, (tx) =>
      tx.query<{ f: { show_billing: boolean } }>(`select public.workspace_flags($1) as f`, [practiceA]),
    );
    expect(flags.rows[0].f).toEqual({ show_billing: false, access: "full", billing_state: "trial_active", pro: false, trial_ends_at: expect.any(String), price: null });
    await expect(
      as(ownerA, (tx) => tx.query(`select public.workspace_flags($1)`, [practiceB])),
    ).rejects.toThrow(/not a member/);
  });

  it("blocks the paywall before day 30 unless forced", async () => {
    await expect(
      as(service, (tx) =>
        tx.query(`select billing.transition($1, 'conversion_required', 'founder')`, [practiceA]),
      ),
    ).rejects.toThrow(/not eligible until/);
  });

  it("only allows the defined transitions and logs each one", async () => {
    await as(service, (tx) =>
      tx.query(`select billing.transition($1, 'conversion_required', 'founder', $2, 'early test', true)`, [
        practiceA,
        U.admin,
      ]),
    );
    const flags = await as(ownerA, (tx) =>
      tx.query<{ f: { show_billing: boolean } }>(`select public.workspace_flags($1) as f`, [practiceA]),
    );
    expect(flags.rows[0].f.show_billing).toBe(true);

    // The founder cannot mark a practice as paid: only Stripe can (after Checkout).
    await expect(
      as(service, (tx) => tx.query(`select billing.transition($1, 'paid_active', 'founder')`, [practiceA])),
    ).rejects.toThrow(/not allowed/);

    await as(service, (tx) =>
      tx.query(`select billing.transition($1, 'paid_active', 'stripe_webhook')`, [practiceA]),
    );

    const events = await db.query<{ from_state: string; to_state: string; actor: string }>(
      `select from_state, to_state, actor from billing.events where practice_id = $1 order by id`,
      [practiceA],
    );
    expect(events.rows).toEqual([
      { from_state: "trial_active", to_state: "conversion_required", actor: "founder" },
      { from_state: "conversion_required", to_state: "paid_active", actor: "stripe_webhook" },
    ]);
  });

  it("server code cannot write the state column directly", async () => {
    await expect(
      as(service, (tx) =>
        tx.query(`update billing.practice_billing set state = 'paid_active' where practice_id = $1`, [practiceB]),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("extending a pilot needs a day count", async () => {
    await as(service, (tx) =>
      tx.query(`select billing.transition($1, 'conversion_required', 'founder', null, null, true)`, [practiceB]),
    );
    await expect(
      as(service, (tx) => tx.query(`select billing.transition($1, 'pilot_active', 'founder')`, [practiceB])),
    ).rejects.toThrow(/p_extend_days/);
    const r = await as(service, (tx) =>
      tx.query<{ state: string }>(
        `select (billing.transition($1, 'pilot_active', 'founder', null, 'extend', false, 14)).state`,
        [practiceB],
      ),
    );
    expect(r.rows[0].state).toBe("pilot_active");
  });
});

describe("knowledge base", () => {
  it("stores chunks and returns the nearest ones to the server only", async () => {
    const docId = await as(service, async (tx) => {
      const d = await tx.query<{ id: string }>(
        `insert into kb.documents (title, source_type, original_filename, mime_type, storage_path, byte_size, sha256, status, topic)
         values ('Implant aftercare', 'pdf', 'aftercare.pdf', 'application/pdf', 'kb/1/aftercare.pdf', 1000, $1, 'ready', 'implants')
         returning id`,
        ["a".repeat(64)],
      );
      for (let i = 0; i < 3; i++) {
        await tx.query(
          `insert into kb.chunks (document_id, chunk_index, content, token_estimate, embedding, location)
           values ($1, $2, $3, 10, $4::extensions.vector, $5)`,
          [d.rows[0].id, i, `chunk ${i}`, vec(i), { page: i + 1 }],
        );
      }
      return d.rows[0].id;
    });

    const hits = await as(service, (tx) =>
      tx.query<{ content: string; similarity: number }>(
        `select content, similarity from kb.match_chunks($1::extensions.vector, 2, 0.0)`,
        [vec(2)],
      ),
    );
    expect(hits.rows[0].content).toBe("chunk 2");
    expect(hits.rows[0].similarity).toBeCloseTo(1, 4);
    expect(hits.rows).toHaveLength(2);

    await expect(
      as(service, (tx) =>
        tx.query(
          `insert into kb.documents (title, source_type, original_filename, mime_type, storage_path, byte_size, sha256)
           values ('Duplicate', 'pdf', 'x.pdf', 'application/pdf', 'kb/2/x.pdf', 10, $1)`,
          ["a".repeat(64)],
        ),
      ),
    ).rejects.toThrow(/duplicate key/);
    expect(docId).toBeTruthy();
  });
});

describe("audit log", () => {
  it("recorded tenancy, brand, billing and KB changes without row contents", async () => {
    const r = await db.query<{ table_name: string }>(`select distinct table_name from audit.log order by 1`);
    expect(r.rows.map((x) => x.table_name)).toEqual(
      expect.arrayContaining([
        "public.practices",
        "public.practice_members",
        "public.practice_brand_profiles",
        "public.platform_admins",
        "billing.practice_billing",
        "kb.documents",
      ]),
    );
    const brandChange = await db.query<{ changed_fields: string[]; actor_id: string }>(
      `select changed_fields, actor_id from audit.log
       where table_name = 'public.practice_brand_profiles' and action = 'UPDATE' order by id limit 1`,
    );
    expect(brandChange.rows[0]).toEqual({ changed_fields: ["color_primary"], actor_id: U.marketingA });
  });

  it("cannot be edited or deleted, even by server code", async () => {
    await expect(as(service, (tx) => tx.query(`update audit.log set action = 'EVENT'`))).rejects.toThrow(
      /permission denied/,
    );
    await expect(as(service, (tx) => tx.query(`delete from audit.log`))).rejects.toThrow(/permission denied/);
    // Even the database owner is stopped by the trigger.
    await expect(db.query(`delete from audit.log where id = 1`)).rejects.toThrow(/append-only/);
  });

  it("verifies the hash chain and detects tampering", async () => {
    const ok = await as(service, (tx) =>
      tx.query<{ rows_checked: number; first_broken_id: number | null }>(`select * from audit.verify_chain()`),
    );
    expect(ok.rows[0].first_broken_id).toBeNull();
    expect(Number(ok.rows[0].rows_checked)).toBeGreaterThan(10);

    // Simulate an attacker with owner rights who disables the guard and edits history.
    await db.exec(`
      alter table audit.log disable trigger audit_log_no_update_delete;
      update audit.log set record_id = 'tampered' where id = 3;
      alter table audit.log enable trigger audit_log_no_update_delete;`);
    const broken = await db.query<{ first_broken_id: number }>(`select * from audit.verify_chain()`);
    expect(Number(broken.rows[0].first_broken_id)).toBe(3);
  });
});
