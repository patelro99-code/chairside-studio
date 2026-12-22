import "server-only";
import type { AiKind } from "@chairside/content";
import { aiAllowanceFor, AiUnavailable } from "@/lib/ai-spend";

export { AiUnavailable };

/**
 * Paid AI media providers, each behind its own switch so nothing is charged until the owner opts in:
 * - Image edits ("Nano Banana", Google Gemini image) and generation: Vercel AI Gateway, AI_IMAGES_ENABLED=1
 * - Photo → video: Runway, RUNWAYML_API_SECRET
 * - Voiceover: ElevenLabs, ELEVENLABS_API_KEY
 * Callers wrap each one in `spend` (lib/ai-spend), which enforces the allowance and the monthly cost ceiling.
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

/** What each allowance has left this month, from Arc's settings. */
export async function allowanceFor(practiceId: string): Promise<Record<AiKind, { limit: number; used: number }>> {
  const a = await aiAllowanceFor(practiceId);
  const kinds: AiKind[] = ["image_edit", "image_gen", "video_gen", "voiceover"];
  return Object.fromEntries(kinds.map((k) => [k, { limit: Number(a.limits[k] ?? 0), used: Number(a.used[k] ?? 0) }])) as Record<AiKind, { limit: number; used: number }>;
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
