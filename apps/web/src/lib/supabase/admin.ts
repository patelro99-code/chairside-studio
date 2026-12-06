import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv, serverEnv } from "@/lib/env";

/**
 * Service-role client: bypasses RLS and can reach the kb, billing and audit schemas.
 * NEVER import this into a Client Component (the `server-only` import enforces that),
 * and only call it after an explicit authorisation check such as requireSuperAdmin().
 */
export function createAdminClient() {
  const key = serverEnv().SUPABASE_SECRET_KEY;
  if (!key) {
    throw new Error("SUPABASE_SECRET_KEY is not set. Add it in Vercel → Settings → Environment Variables and redeploy.");
  }
  return createClient(publicEnv.NEXT_PUBLIC_SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
