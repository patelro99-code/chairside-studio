/**
 * Create (or update) your Super-Admin account.
 *
 *   pnpm --filter web seed:admin
 *
 * Reads SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD from apps/web/.env.local.
 * For a hosted project add --allow-remote (do this once, then remove the
 * password from the env file).
 */
import { adminClient, assertLocal, ensureUser, requireEnv } from "./_lib";

async function main() {
  assertLocal();
  const email = requireEnv("SEED_ADMIN_EMAIL");
  const password = requireEnv("SEED_ADMIN_PASSWORD");
  if (password.length < 12) {
    console.error("SEED_ADMIN_PASSWORD must be at least 12 characters.");
    process.exit(1);
  }

  const admin = adminClient();
  const userId = await ensureUser(admin, email, password, "Super-Admin");

  const { error } = await admin.from("platform_admins").upsert({ user_id: userId }, { onConflict: "user_id" });
  if (error) throw error;

  console.log(`✔ Super-Admin ready: ${email} (${userId})`);
  console.log("  Sign in at http://localhost:3000/login");
}

main().catch((err) => {
  console.error("✖", err.message ?? err);
  process.exit(1);
});
