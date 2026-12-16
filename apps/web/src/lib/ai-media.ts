import "server-only";
import { aiAllowance, type AiKind } from "@chairside/content";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Paid AI media providers, each behind its own switch so nothing is charged until the owner opts in:
 * - Image edits ("Nano Banana", Google Gemini image) and generation: Vercel AI Gateway, AI_IMAGES_ENABLED=1
 * - Photo → video: Runway, RUNWAYML_API_SECRET
 * - Voiceover: ElevenLabs, ELEVENLABS_API_KEY
 * Every call is metered in ai_usage against the plan's monthly allowance.
 */

export const providers = () => ({
  imageAi: process.env.AI_IMAGES_ENABLED === "1",
  runway: Boolean(process.env.RUNWAYML_API_SECRET?.trim()),
  elevenlabs: Boolean(process.env.ELEVENLABS_API_KEY?.trim()),
});

const EDIT_MODEL = () => process.env.AI_EDIT_MODEL?.trim() || "google/gemini-2.5-flash-image";
const RUNWAY_MODEL = () => process.env.RUNWAY_MODEL?.trim() || "gen4_turbo";
const RUNWAY = "https://api.dev.runwayml.com/v1";
const VOICE = () => process.env.ELEVENLABS_VOICE_ID?.trim() || "JBFqnCBsd6RMkjVDRZzb";

function monthStartUtc(): string {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1) - 3600_000).toISOString();
}

export async function allowanceFor(practiceId: string): Promise<Record<AiKind, { limit: number; used: number }>> {
  const db = createAdminClient();
  const [{ data: bill }, { data: rows }] = await Promise.all([
    db.schema("billing").from("practice_billing").select("plan, state").eq("practice_id", practiceId).maybeSingle(),
    db.from("ai_usage").select("kind, units").eq("practice_id", practiceId).gte("created_at", monthStartUtc()),
  ]);
  const plan = "studio_pro" as const; // free app: every practice gets every feature (monthly cost caps still apply)
  const paying = ["conversion_required", "paid_active", "past_due"].includes((bill?.state as string | undefined) ?? "");
  const limits = aiAllowance(plan, !paying);
  const used: Record<string, number> = {};
  for (const r of rows ?? []) used[r.kind as string] = (used[r.kind as string] ?? 0) + (r.units as number);
  return Object.fromEntries((Object.keys(limits) as AiKind[]).map((k) => [k, { limit: limits[k], used: used[k] ?? 0 }])) as Record<AiKind, { limit: number; used: number }>;
}

export class AiUnavailable extends Error {}

export async function assertAllowance(practiceId: string, kind: AiKind) {
  const a = (await allowanceFor(practiceId))[kind];
  if (a.limit === 0) throw new AiUnavailable("This is a Studio Pro feature.");
  if (a.used >= a.limit) throw new AiUnavailable(`You've used this month's ${a.limit} ${kind.replace("_", " ")}s. It resets on the 1st.`);
}

export async function recordUsage(practiceId: string, kind: AiKind, provider: "ai_gateway" | "runway" | "elevenlabs", actor: string | null, ref: string | null, units = 1) {
  await createAdminClient().from("ai_usage").insert({ practice_id: practiceId, kind, provider, units, actor, ref });
}

/* ---------------- Image edit (Nano Banana via AI Gateway) ---------------- */

export async function nanoBananaEdit(image: Uint8Array, prompt: string): Promise<Uint8Array> {
  if (!providers().imageAi) throw new AiUnavailable("AI photo editing isn't switched on yet.");
  const { generateImage } = await import("ai");
  const { image: out } = await generateImage({ model: EDIT_MODEL(), prompt: { images: [image], text: prompt }, abortSignal: AbortSignal.timeout(90_000) });
  return out.uint8Array;
}

/* ---------------- Runway: photo → video ---------------- */

function runwayHeaders() {
  return { authorization: `Bearer ${process.env.RUNWAYML_API_SECRET}`, "x-runway-version": "2024-11-06", "content-type": "application/json" };
}

export async function runwayStart(imageDataUri: string, promptText: string, portrait: boolean, seconds = 5): Promise<string> {
  if (!providers().runway) throw new AiUnavailable("AI video isn't switched on yet.");
  const res = await fetch(`${RUNWAY}/image_to_video`, {
    method: "POST",
    headers: runwayHeaders(),
    body: JSON.stringify({ model: RUNWAY_MODEL(), promptImage: [{ uri: imageDataUri, position: "first" }], promptText: promptText.slice(0, 1000), ratio: portrait ? "720:1280" : "1280:720", duration: seconds }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!res.ok || !body.id) throw new Error(body.error ?? `Runway ${res.status}`);
  return body.id;
}

/** Runway text → video, for scenes made from a post's caption. Gen-4.5 takes 1280:720 or 720:1280, 2–10 s. */
const RUNWAY_TEXT_MODEL = () => process.env.RUNWAY_TEXT_MODEL?.trim() || "gen4.5";

export async function runwayTextStart(promptText: string, portrait: boolean, seconds = 5): Promise<string> {
  if (!providers().runway) throw new AiUnavailable("AI video isn't switched on yet. Add a Runway key in Automations & keys.");
  const res = await fetch(`${RUNWAY}/text_to_video`, {
    method: "POST",
    headers: runwayHeaders(),
    body: JSON.stringify({ model: RUNWAY_TEXT_MODEL(), promptText: promptText.slice(0, 1000), ratio: portrait ? "720:1280" : "1280:720", duration: Math.max(2, Math.min(10, Math.round(seconds))) }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!res.ok || !body.id) throw new Error(body.error ?? `Runway ${res.status}`);
  return body.id;
}

export async function runwayStatus(taskId: string): Promise<{ status: "pending" | "ready" | "failed"; url?: string; error?: string }> {
  const res = await fetch(`${RUNWAY}/tasks/${encodeURIComponent(taskId)}`, { headers: runwayHeaders(), signal: AbortSignal.timeout(15_000) });
  const t = (await res.json().catch(() => ({}))) as { status?: string; output?: string[]; failure?: string };
  if (t.status === "SUCCEEDED" && t.output?.[0]) return { status: "ready", url: t.output[0] };
  if (t.status === "FAILED" || t.status === "CANCELLED") return { status: "failed", error: t.failure ?? "The video couldn't be made." };
  return { status: "pending" };
}

/* ---------------- ElevenLabs: voiceover ---------------- */

export async function elevenVoiceover(text: string): Promise<Uint8Array> {
  if (!providers().elevenlabs) throw new AiUnavailable("Voiceovers aren't switched on yet.");
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${VOICE()}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY!, "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify({ text: text.slice(0, 2500), model_id: process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_multilingual_v2" }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
