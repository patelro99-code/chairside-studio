import "server-only";
import { awsConfigured } from "@/lib/integrations";

/**
 * Claude via Amazon Bedrock, in London only: the bare model id runs in
 * eu-west-2, whereas an "eu." id can be answered from other EU countries. Live
 * when AWS credentials exist; callers fall back to the extractive drafter
 * otherwise or on any model error, so generation never blocks.
 */
export const TEXT_MODEL_ID = () => process.env.BEDROCK_TEXT_MODEL_ID?.trim() || "anthropic.claude-sonnet-5-5";

/** Claude 5 models refuse temperature, and would otherwise spend the token limit on thinking first. */
export const MODEL_OPTIONS = { thinking: { type: "between_tools" } } as const;

export function llmConfigured(): boolean {
  return awsConfigured();
}

export async function completeJson(system: string, user: string): Promise<string> {
  const { BedrockRuntimeClient, InvokeModelCommand } = await import("@aws-sdk/client-bedrock-runtime");
  const client = new BedrockRuntimeClient({ region: process.env.AWS_REGION ?? "eu-west-2", maxAttempts: 3 });
  const res = await client.send(
    new InvokeModelCommand({
      modelId: TEXT_MODEL_ID(),
      contentType: "application/json",
      accept: "application/json",
      body: JSON.stringify({
        anthropic_version: "bedrock-2023-05-31",
        max_tokens: 3000,
        ...MODEL_OPTIONS,
        system,
        messages: [{ role: "user", content: [{ type: "text", text: user }] }],
      }),
    }),
  );
  const out = JSON.parse(new TextDecoder().decode(res.body)) as { content?: Array<{ type: string; text?: string }> };
  const text = out.content?.find((c) => c.type === "text")?.text;
  if (!text) throw new Error("Empty model response");
  return text;
}
