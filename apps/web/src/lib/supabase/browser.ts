"use client";

import { createBrowserClient } from "@supabase/ssr";

/** Browser client (publishable key, RLS applies). Used only for signed uploads in Sprint 1. */
export function createBrowserSupabase() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
  );
}
