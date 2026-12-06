import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name}. Copy apps/web/.env.example to apps/web/.env.local and fill it in.`);
    process.exit(1);
  }
  return value;
}

export const SUPABASE_URL = () => requireEnv("NEXT_PUBLIC_SUPABASE_URL");

/** Service-role client for scripts (bypasses RLS). */
export function adminClient(): SupabaseClient {
  return createClient(SUPABASE_URL(), requireEnv("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Client with the publishable key, as a browser would have. */
export function publicClient(): SupabaseClient {
  return createClient(SUPABASE_URL(), requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Refuse to create test data anywhere except a local Supabase unless explicitly allowed. */
export function assertLocal(): void {
  const url = new URL(SUPABASE_URL());
  const local = ["127.0.0.1", "localhost", "0.0.0.0"].includes(url.hostname);
  if (!local && !process.argv.includes("--allow-remote")) {
    console.error(`Refusing to run against ${url.host}. This script is for local Supabase only.`);
    process.exit(1);
  }
}

/** Create a confirmed user, or return the existing one with that email. */
export async function ensureUser(
  admin: SupabaseClient,
  email: string,
  password: string,
  fullName: string,
): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (data.user) return data.user.id;
  if (error && !/already|registered|exists/i.test(error.message)) throw error;

  for (let page = 1; page < 50; page++) {
    const { data: list, error: listError } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (listError) throw listError;
    const found = list.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (found) {
      await admin.auth.admin.updateUserById(found.id, { password });
      return found.id;
    }
    if (list.users.length < 200) break;
  }
  throw new Error(`Could not create or find user ${email}`);
}
