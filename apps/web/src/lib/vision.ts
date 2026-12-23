import "server-only";
import sharp from "sharp";
import { parseVisionAnswer, VISION_PROMPT, type Signal } from "@chairside/content";
import { spend } from "@/lib/ai-spend";
import { awsConfigured } from "@/lib/integrations";
import { MODEL_OPTIONS, TEXT_MODEL_ID } from "@/lib/content/llm";

/**
 * Image recognition for case classification: Claude on Amazon Bedrock (EU inference profile),
 * shown a downsized copy of the already-scrubbed photo. Returns null in sandbox or on any error,
 * so classification falls back to file/folder names; it never blocks ingestion.
 */
export type VisionSignal = Signal & { facesVisible: boolean | null };

export function visionConfigured(): boolean {
  return awsConfigured() && process.env.VISION_CLASSIFICATION !== "off";
}

export async function classifyPhoto(bytes: Uint8Array, practiceId: string): Promise<VisionSignal | null> {
  if (!visionConfigured()) return null;
  try {
    const small = await sharp(bytes).resize({ width: 768, height: 768, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    const { BedrockRuntimeClient, InvokeModelCommand } = await import("@aws-sdk/client-bedrock-runtime");
    const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? "eu-west-2", maxAttempts: 2 });
    const res = await spend({ practiceId, kind: "vision", provider: "bedrock", cost: "vision" }, () => client.send(
      new InvokeModelCommand({
        modelId: process.env.BEDROCK_VISION_MODEL_ID?.trim() || TEXT_MODEL_ID(),
        contentType: "application/json",
        accept: "application/json",
        body: JSON.stringify({
          anthropic_version: "bedrock-2023-05-31",
          max_tokens: 200,
          ...MODEL_OPTIONS,
          system: VISION_PROMPT,
          messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: small.toString("base64") } }, { type: "text", text: "Classify this photo." }] }],
        }),
      }),
    ));
    const out = JSON.parse(new TextDecoder().decode(res.body)) as { content?: Array<{ type: string; text?: string }> };
    return parseVisionAnswer(out.content?.find((c) => c.type === "text")?.text ?? "");
  } catch (err) {
    console.error("vision classification failed", (err as Error).name);
    return null;
  }
}
