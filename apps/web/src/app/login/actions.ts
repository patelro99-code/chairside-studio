"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { safeNextPath } from "@/lib/app-url";
import { createClient } from "@/lib/supabase/server";

const credentials = z.object({
  email: z.email().max(320),
  password: z.string().min(8).max(200),
});

export interface SignInState {
  error: string | null;
}

export async function signIn(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = credentials.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: "Enter a valid email and a password of at least 8 characters." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  // Same message for unknown email and wrong password: don't reveal which accounts exist.
  if (error) return { error: "Those details don't match an account." };

  const next = safeNextPath(String(formData.get("next") ?? ""), "/portal");
  redirect(next);
}
