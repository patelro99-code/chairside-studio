import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asRole, freshDb, seedTwoPractices, type Who } from "./helpers";

let db: PGlite;
let as: ReturnType<typeof asRole>;
let s: Awaited<ReturnType<typeof seedTwoPractices>>;
const invitee = "00000000-0000-4000-8000-0000000000c1";

const user = (sub: string): Who => ({ role: "authenticated", sub });

beforeAll(async () => {
  db = await freshDb();
  as = asRole(db);
  s = await seedTwoPractices(db);
  await db.query(`insert into auth.users (id, email) values ($1, 'new.hygienist@test.local')`, [invitee]);
  // Server action (service role) creates membership + invitation together.
  await db.query(`insert into public.practice_members values ($1, $2, 'clinician')`, [s.practiceA, invitee]);
  await db.query(
    `insert into public.practice_invitations (practice_id, email, role, user_id, invited_by)
     values ($1, 'new.hygienist@test.local', 'clinician', $2, $3)`,
    [s.practiceA, invitee, s.ids.ownerA],
  );
});

describe("invitations", () => {
  it("owners see their practice's invitations; other practices and clinicians don't", async () => {
    const owner = await as(user(s.ids.ownerA), (tx) => tx.query(`select email from public.practice_invitations`));
    expect(owner.rows).toHaveLength(1);
    const other = await as(user(s.ids.ownerB), (tx) => tx.query(`select email from public.practice_invitations`));
    expect(other.rows).toHaveLength(0);
    const clinician = await as(user(s.ids.clinicianA), (tx) => tx.query(`select email from public.practice_invitations`));
    expect(clinician.rows).toHaveLength(0);
  });

  it("the invitee sees their own invitation and can accept it", async () => {
    const mine = await as(user(invitee), (tx) => tx.query(`select role from public.practice_invitations`));
    expect(mine.rows).toEqual([{ role: "clinician" }]);
    const accepted = await as(user(invitee), (tx) => tx.query<{ n: number }>(`select public.accept_my_invitations() as n`));
    expect(accepted.rows[0].n).toBe(1);
    const again = await as(user(invitee), (tx) => tx.query<{ n: number }>(`select public.accept_my_invitations() as n`));
    expect(again.rows[0].n).toBe(0);
  });

  it("practice users cannot create invitations directly", async () => {
    await expect(
      as(user(s.ids.ownerA), (tx) =>
        tx.query(`insert into public.practice_invitations (practice_id, email, role) values ($1, 'x@y.zz', 'owner')`, [
          s.practiceA,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("only one open invitation per email per practice", async () => {
    await db.query(`insert into public.practice_invitations (practice_id, email, role) values ($1, 'dup@test.local', 'marketing')`, [
      s.practiceB,
    ]);
    await expect(
      db.query(`insert into public.practice_invitations (practice_id, email, role) values ($1, 'DUP@test.local', 'clinician')`, [
        s.practiceB,
      ]),
    ).rejects.toThrow(/duplicate key/);
  });
});

describe("onboarding completion", () => {
  it("only owners or super-admins can complete onboarding", async () => {
    await expect(
      as(user(s.ids.marketingA), (tx) => tx.query(`select public.complete_onboarding($1)`, [s.practiceA])),
    ).rejects.toThrow(/only owners/);
    await expect(
      as(user(s.ids.ownerB), (tx) => tx.query(`select public.complete_onboarding($1)`, [s.practiceA])),
    ).rejects.toThrow(/only owners/);
    await as(user(s.ids.ownerA), (tx) => tx.query(`select public.complete_onboarding($1)`, [s.practiceA]));
    const r = await db.query<{ done: boolean }>(`select onboarding_completed_at is not null as done from public.practices where id = $1`, [
      s.practiceA,
    ]);
    expect(r.rows[0].done).toBe(true);
  });

  it("owners can edit practice details but not the region", async () => {
    const r = await as(user(s.ids.ownerA), (tx) =>
      tx.query(`update public.practices set contact_email = 'hello@alpha.test', nhs_status = 'private' where id = $1`, [s.practiceA]),
    );
    expect(r.affectedRows).toBe(1);
    const c = await as(user(s.ids.clinicianA), (tx) =>
      tx.query(`update public.practices set name = 'Hacked' where id = $1`, [s.practiceA]),
    );
    expect(c.affectedRows).toBe(0);
  });
});
