/**
 * Tenant-isolation check against your running local Supabase, through the
 * real API exactly as a browser would call it.
 *
 *   pnpm --filter web seed:practices      (once)
 *   pnpm --filter web verify:isolation
 *
 * Exits non-zero if any check fails.
 */
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient, publicClient } from "./_lib";

type Role = "owner" | "clinician" | "marketing";
type Seed = Record<"alpha" | "beta", { practiceId: string; users: Record<Role, { email: string; password: string }> }>;

const results: { name: string; pass: boolean; detail?: string }[] = [];
function check(name: string, pass: boolean, detail?: string) {
  results.push({ name, pass, detail });
}

async function signedIn(email: string, password: string): Promise<SupabaseClient> {
  const client = publicClient();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`Sign-in failed for ${email}: ${error.message}`);
  return client;
}

const denied = (error: { message?: string; code?: string } | null) =>
  Boolean(error) && /permission denied|not allowed|42501|row-level security/i.test(`${error?.message} ${error?.code}`);

async function main() {
  let seed: Seed;
  try {
    seed = JSON.parse(readFileSync(".verify-users.json", "utf8"));
  } catch {
    console.error("Run `pnpm --filter web seed:practices` first.");
    process.exit(1);
  }
  const A = seed.alpha;
  const B = seed.beta;

  const ownerA = await signedIn(A.users.owner.email, A.users.owner.password);
  const clinicianA = await signedIn(A.users.clinician.email, A.users.clinician.password);
  const marketingA = await signedIn(A.users.marketing.email, A.users.marketing.password);
  const ownerB = await signedIn(B.users.owner.email, B.users.owner.password);
  const anon = publicClient();

  // 1. Practices and memberships
  {
    const { data } = await ownerA.from("practices").select("id");
    const ids = (data ?? []).map((r) => r.id);
    check("Owner A sees only practice A", ids.length === 1 && ids[0] === A.practiceId, JSON.stringify(ids));
  }
  {
    const { data } = await ownerA.from("practice_members").select("practice_id");
    check(
      "Owner A sees only practice A's team",
      (data ?? []).length > 0 && (data ?? []).every((r) => r.practice_id === A.practiceId),
    );
  }
  {
    const { data } = await ownerB.from("practices").select("id").eq("id", A.practiceId);
    check("Owner B cannot read practice A", (data ?? []).length === 0);
  }
  {
    const { data } = await anon.from("practices").select("id");
    check("Signed-out visitors see no practices", (data ?? []).length === 0);
  }

  // 2. Brand profiles (RBAC)
  {
    const { data } = await ownerB.from("practice_brand_profiles").select("practice_id").eq("practice_id", A.practiceId);
    check("Owner B cannot read practice A's brand kit", (data ?? []).length === 0);
  }
  {
    const { data } = await ownerB
      .from("practice_brand_profiles")
      .update({ color_accent: "#000000" })
      .eq("practice_id", A.practiceId)
      .select("practice_id");
    check("Owner B cannot edit practice A's brand kit", (data ?? []).length === 0);
  }
  {
    const { data } = await clinicianA
      .from("practice_brand_profiles")
      .update({ color_accent: "#111111" })
      .eq("practice_id", A.practiceId)
      .select("practice_id");
    check("Clinician cannot edit the brand kit", (data ?? []).length === 0);
  }
  {
    const { data } = await marketingA
      .from("practice_brand_profiles")
      .update({ color_accent: "#E0A458" })
      .eq("practice_id", A.practiceId)
      .select("practice_id");
    check("Marketing staff can edit their own brand kit", (data ?? []).length === 1);
  }
  {
    const { error } = await ownerA.from("practices").insert({ name: "Rogue", slug: "rogue-practice" });
    check("Practice owners cannot create practices", denied(error), error?.message);
  }
  {
    const { data: me } = await ownerA.auth.getUser();
    const { error } = await ownerA.from("platform_admins").insert({ user_id: me.user!.id });
    check("Practice users cannot make themselves Super-Admin", denied(error), error?.message);
  }

  // 3. Knowledge base: invisible to practices
  {
    const { error } = await ownerA.schema("kb").from("documents").select("id").limit(1);
    check("Practice user cannot list KB documents", denied(error), error?.message);
  }
  {
    const { error } = await ownerA.schema("kb").from("chunks").select("content").limit(1);
    check("Practice user cannot read KB chunks", denied(error), error?.message);
  }
  {
    const zero = `[${new Array(1024).fill(0).join(",")}]`;
    const { error } = await ownerA.schema("kb").rpc("match_chunks", { query_embedding: zero });
    check("Practice user cannot run KB similarity search", denied(error), error?.message);
  }
  {
    const { data: list } = await ownerA.storage.from("kb-source").list();
    const { data: file, error } = await ownerA.storage.from("kb-source").download("anything.pdf");
    check("Practice user cannot list or download source files", (list ?? []).length === 0 && !file, error?.message);
  }

  // 4. Billing: silent during pilot
  {
    const { error } = await ownerA.schema("billing").from("practice_billing").select("*");
    check("Practice user cannot read billing state", denied(error), error?.message);
  }
  {
    const { data, error } = await ownerA.rpc("workspace_flags", { p_practice_id: A.practiceId });
    check(
      "Pilot practice gets show_billing = false",
      !error && (data as { show_billing: boolean })?.show_billing === false,
      error?.message ?? JSON.stringify(data),
    );
  }
  {
    const { error } = await ownerA.rpc("workspace_flags", { p_practice_id: B.practiceId });
    check("Practice user cannot query another practice's flags", Boolean(error), error?.message);
  }

  // 5. Audit log
  {
    const { error } = await ownerA.schema("audit").from("log").select("id").limit(1);
    check("Practice user cannot read the audit log", denied(error), error?.message);
  }
  {
    const { data, error } = await adminClient().schema("audit").rpc("verify_chain");
    const row = Array.isArray(data) ? data[0] : data;
    check(
      "Audit hash chain is intact",
      !error && row?.first_broken_id === null && Number(row?.rows_checked) > 0,
      error?.message ?? JSON.stringify(row),
    );
  }

  // Report
  const width = Math.max(...results.map((r) => r.name.length));
  for (const r of results) {
    console.log(`${r.pass ? "✔ PASS" : "✖ FAIL"}  ${r.name.padEnd(width)}${!r.pass && r.detail ? `  (${r.detail})` : ""}`);
  }
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error("✖", err.message ?? err);
  process.exit(1);
});
