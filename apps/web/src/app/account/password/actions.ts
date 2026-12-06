"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export interface PasswordState {
  error: string | null;
}

export async function setPassword(_prev: PasswordState, formData: FormData): Promise<PasswordState> {
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password.length < 12) return { error: "Use at least 12 characters." };
  if (password.length > 200) return { error: "That password is too long." };
  if (password !== confirm) return { error: "The passwords don't match." };

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/sign-in");

  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message };
  redirect("/portal");
}
