/** Starts the local stand-in with two practices and one of each kind of person. Test only; every password is a throwaway. */
import { writeFileSync } from "node:fs";
import { startLocalSupabase } from "./local-supabase";

const PW = "local-test-password";
const s = await startLocalSupabase(Number(process.env.PORT ?? 54321));
const people = {
  admin: await s.addUser("founder@arc.test", PW, "Arc Founder"),
  ownerA: await s.addUser("owner@riverside.test", PW, "Dr Olive Owner"),
  clinicianA: await s.addUser("clinician@riverside.test", PW, "Dr Cal Clinician"),
  marketingA: await s.addUser("marketing@riverside.test", PW, "Mo Marketing"),
  ownerB: await s.addUser("owner@hillside.test", PW, "Dr Bo Hillside"),
};
await s.db.query(`insert into public.platform_admins (user_id) values ($1)`, [people.admin]);
const practice = async (name: string, slug: string) =>
  (await s.db.query<{ id: string }>(`insert into public.practices (name, slug, region, nhs_status, public_phone, onboarding_completed_at) values ($1, $2, 'uk', 'mixed', '01234 567890', now()) returning id`, [name, slug])).rows[0].id;
const A = await practice("Riverside Dental", "riverside");
const B = await practice("Hillside Dental", "hillside");
await s.db.query(`insert into public.practice_members (practice_id, user_id, role) values ($1, $2, 'owner'), ($1, $3, 'clinician'), ($1, $4, 'marketing'), ($5, $6, 'owner')`, [A, people.ownerA, people.clinicianA, people.marketingA, B, people.ownerB]);
await s.db.query(`insert into public.practice_clinicians (practice_id, display_name, registration_number, active) values ($1, 'Dr Olive Owner', '123456', true)`, [A]);
await s.db.query(`update public.practice_brand_profiles set website_url = 'https://riverside.example', color_primary = '#0F4C5C', color_accent = '#E0A458' where practice_id = $1`, [A]);

/** The test driver runs SQL through this, to set up situations and to read what was recorded. */
const { createServer } = await import("node:http");
createServer(async (req, res) => {
  let b = "";
  for await (const c of req) b += c;
  try {
    const { sql, params } = JSON.parse(b);
    res.end(JSON.stringify({ rows: (await s.db.query(sql, params ?? [])).rows }));
  } catch (e) {
    res.end(JSON.stringify({ error: (e as Error).message }));
  }
}).listen(54322, "127.0.0.1");

const state = { url: s.url, A, B, people, password: PW, tokens: Object.fromEntries(Object.entries({ ownerA: "owner@riverside.test", clinicianA: "clinician@riverside.test", marketingA: "marketing@riverside.test", ownerB: "owner@hillside.test" }).map(([k, e]) => [k, s.tokenFor(people[k as keyof typeof people], e)])) };
writeFileSync(process.env.STATE ?? "/tmp/arc-e2e.json", JSON.stringify(state, null, 2));
console.log("ready", A, B);
setInterval(() => { for (const l of s.log.splice(0)) console.log("ERR", l); }, 500);
