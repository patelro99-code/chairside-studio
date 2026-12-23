import { beforeEach, describe, expect, it, vi } from "vitest";

const sent: Array<{ region: string; modelId: string; body: Record<string, unknown> }> = [];
vi.mock("@aws-sdk/client-bedrock-runtime", () => ({
  BedrockRuntimeClient: class {
    constructor(private readonly o: { region: string }) {}
    async send(c: { input: { modelId: string; body: string } }) {
      sent.push({ region: this.o.region, modelId: c.input.modelId, body: JSON.parse(c.input.body) });
      return { body: new TextEncoder().encode(JSON.stringify({ content: [{ type: "text", text: "{}" }] })) };
    }
  },
  InvokeModelCommand: class {
    constructor(readonly input: unknown) {}
  },
}));
const { completeJson } = await import("../src/lib/content/llm");

beforeEach(() => {
  sent.length = 0;
  vi.stubEnv("AWS_REGION", "eu-west-2");
  vi.stubEnv("BEDROCK_TEXT_MODEL_ID", "");
});

describe("Arc's text model stays in London", () => {
  it("asks for a model id with no regional prefix, in eu-west-2", async () => {
    await completeJson("system", "user");
    expect(sent[0]!.region).toBe("eu-west-2");
    expect(sent[0]!.modelId).toBe("anthropic.claude-sonnet-5-5");
    expect(sent[0]!.modelId).not.toMatch(/^(eu|us|global|apac)\./);
  });

  it("sends none of the settings the model refuses", async () => {
    await completeJson("system", "user");
    for (const k of ["temperature", "top_p", "top_k"]) expect(sent[0]!.body).not.toHaveProperty(k);
    expect(sent[0]!.body.thinking).toEqual({ type: "between_tools" });
  });
});
