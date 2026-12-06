/**
 * Create two isolated test practices with one user per role, for the
 * tenant-isolation check. Local Supabase only.
 *
 *   pnpm --filter web seed:practices
 *
 * Writes the test logins to apps/web/.verify-users.json (git-ignored).
 */
import { writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { adminClient, assertLocal, ensureUser } from "./_lib";

type Role = "owner" | "clinician" | "marketing";

const PRACTICES = [
  { key: "alpha", name: "Isolation Test Alpha Dental", slug: "isolation-test-alpha" },
  { key: "beta", name: "Isolation Test Beta Smiles", slug: "isolation-test-beta" },
] as const;
const ROLES: Role[] = ["owner", "clinician", "marketing"];

async function main() {
  assertLocal();
  const admin = adminClient();
  const output: Record<string, { practiceId: string; users: Record<Role, { email: string; password: string }> }> = {};

  for (const p of PRACTICES) {
    const { data: practice, error } = await admin
      .from("practices")
      .upsert({ name: p.name, slug: p.slug, region: "uk", locale: "en-GB", nhs_status: "mixed" }, { onConflict: "slug" })
      .select("id")
      .single();
    if (error || !practice) throw error ?? new Error("practice not created");

    const users = {} as Record<Role, { email: string; password: string }>;
    for (const role of ROLES) {
      const email = `${role}.${p.key}@isolation.test`;
      const password = `Test-${randomBytes(9).toString("base64url")}`;
      const userId = await ensureUser(admin, email, password, `${role} ${p.key}`);
      const { error: memberError } = await admin
        .from("practice_members")
        .upsert({ practice_id: practice.id, user_id: userId, role }, { onConflict: "practice_id,user_id" });
      if (memberError) throw memberError;
      users[role] = { email, password };
    }
    output[p.key] = { practiceId: practice.id, users };
    console.log(`✔ ${p.name} (${practice.id}) with owner, clinician, marketing users`);
  }

  writeFileSync(".verify-users.json", JSON.stringify(output, null, 2));
  console.log("  Test logins saved to apps/web/.verify-users.json");
}

main().catch((err) => {
  console.error("✖", err.message ?? err);
  process.exit(1);
});
