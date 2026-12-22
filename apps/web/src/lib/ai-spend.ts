import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { plain } from "@/lib/signoff";

/**
 * Every paid AI call goes through `spend`. The database books the estimated cost first, against the
 * practice's monthly allowance and cost ceiling, so two requests at once can't both slip under the limit.
 */

export class AiUnavailable extends Error {}

export type SpendKind = "image_edit" | "image_gen" | "video_gen" | "voiceover" | "text" | "vision";
export type CostKey = "text" | "vision" | "image_edit" | "image_gen" | "voiceover" | "video_text_second" | "video_photo_second";
export interface Spend {
  practiceId: string;
  kind: SpendKind;
  provider: "ai_gateway" | "runway" | "elevenlabs" | "bedrock" | "rekognition";
  cost: CostKey;
  quantity?: number;
  actor?: string | null;
}

export async function spend<T>(s: Spend, call: () => Promise<T>): Promise<T> {
  const db = createAdminClient();
  const { data: id, error } = await db.rpc("reserve_ai_spend", { p_practice_id: s.practiceId, p_kind: s.kind, p_provider: s.provider, p_cost_key: s.cost, p_quantity: s.quantity ?? 1, p_actor: s.actor || null });
  if (error || !id) throw new AiUnavailable(error ? plain(error.message) : "AI isn't available right now.");
  try {
    return await call();
  } catch (e) {
    // After a timeout the provider may still charge us, so the cost stays booked.
    const name = (e as Error).name;
    if (name !== "TimeoutError" && name !== "AbortError") await db.rpc("release_ai_spend", { p_id: id });
    throw e;
  }
}

export interface Allowance {
  tier: string;
  limits: Record<string, number>;
  used: Record<string, number>;
  spent_pence: number;
  ceiling_pence: number;
}

export async function aiAllowanceFor(practiceId: string): Promise<Allowance> {
  const { data, error } = await createAdminClient().rpc("ai_allowance", { p_practice_id: practiceId });
  if (error || !data) return { tier: "none", limits: {}, used: {}, spent_pence: 0, ceiling_pence: 0 };
  const a = data as Allowance;
  return { ...a, limits: a.limits ?? {}, used: a.used ?? {}, spent_pence: Number(a.spent_pence), ceiling_pence: Number(a.ceiling_pence ?? 0) };
}

/** Is this practice in its trial, pilot or a paid month? Background jobs check this before doing any work. */
export async function hasAccess(practiceId: string): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc("practice_access", { p_practice_id: practiceId });
  return !error && data === "full";
}
