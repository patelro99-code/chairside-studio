import { BedrockRuntimeClient, InvokeModelCommand } from "@aws-sdk/client-bedrock-runtime";

export const EMBEDDING_DIMENSIONS = 1024;

export interface Embedder {
  /** Stored on each document so you know which vectors are comparable. */
  readonly model: string;
  embed(texts: string[]): Promise<number[][]>;
}

/**
 * Amazon Titan Text Embeddings V2 on Bedrock, called in-region (eu-west-2 for the
 * UK cell). Your knowledge base contains no patient data, but keeping it in London
 * means one data map for the whole UK cell.
 */
export class BedrockTitanEmbedder implements Embedder {
  readonly model: string;
  private readonly client: BedrockRuntimeClient;
  private readonly concurrency: number;

  constructor(opts: { region: string; modelId?: string; concurrency?: number }) {
    this.model = opts.modelId ?? "amazon.titan-embed-text-v2:0";
    this.client = new BedrockRuntimeClient({ region: opts.region, maxAttempts: 6 });
    this.concurrency = opts.concurrency ?? 4;
  }

  async embed(texts: string[]): Promise<number[][]> {
    const out: number[][] = new Array(texts.length);
    let next = 0;
    const worker = async () => {
      while (next < texts.length) {
        const i = next++;
        out[i] = await this.embedOne(texts[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, texts.length) }, worker));
    return out;
  }

  private async embedOne(text: string): Promise<number[]> {
    // Titan V2 accepts up to 8,192 tokens; our chunks are ~800, this is a safety cap.
    const inputText = text.slice(0, 30_000);
    const res = await this.client.send(
      new InvokeModelCommand({
        modelId: this.model,
        contentType: "application/json",
        accept: "application/json",
        body: JSON.stringify({ inputText, dimensions: EMBEDDING_DIMENSIONS, normalize: true }),
      }),
    );
    const parsed = JSON.parse(new TextDecoder().decode(res.body)) as { embedding?: number[] };
    if (!parsed.embedding || parsed.embedding.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(`Bedrock returned an unexpected embedding (length ${parsed.embedding?.length ?? 0})`);
    }
    return parsed.embedding;
  }
}

/**
 * DEVELOPMENT ONLY. Deterministic lexical "embedding" (hashed words and word pairs).
 * Lets you run the whole pipeline offline with no AWS account. Matches shared words,
 * not meaning, so never use it for real practices. The app refuses it in production.
 */
export class DevHashEmbedder implements Embedder {
  readonly model = "dev-hash-v1";

  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => DevHashEmbedder.vector(t));
  }

  static vector(text: string): number[] {
    const v = new Float64Array(EMBEDDING_DIMENSIONS);
    const words = text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .match(/[a-z0-9]{2,}/g) ?? [];
    const features = [...words, ...words.slice(1).map((w, i) => `${words[i]}_${w}`)];
    for (const f of features) {
      const h = fnv1a(f);
      v[h % EMBEDDING_DIMENSIONS] += (h & 0x80000000) === 0 ? 1 : -1;
    }
    const norm = Math.hypot(...v) || 1;
    return Array.from(v, (x) => x / norm);
  }
}

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export type EmbeddingProvider = "auto" | "bedrock" | "dev-hash";

export interface EmbedderEnv {
  [key: string]: string | undefined;
  EMBEDDINGS_PROVIDER?: string;
  AWS_REGION?: string;
  AWS_ACCESS_KEY_ID?: string;
  AWS_SECRET_ACCESS_KEY?: string;
  AWS_ROLE_ARN?: string;
  AWS_PROFILE?: string;
  BEDROCK_EMBEDDING_MODEL_ID?: string;
}

/** True when the AWS SDK will find credentials (keys, an OIDC role, or a CLI profile). */
export function hasAwsCredentials(env: EmbedderEnv): boolean {
  return Boolean(
    (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) || env.AWS_ROLE_ARN || env.AWS_PROFILE,
  );
}

/**
 * "auto" (default): Bedrock when AWS credentials are present, otherwise the
 * offline dev-hash sandbox. Documents record which model embedded them, so
 * switching to Bedrock later only needs a Re-process.
 */
export function createEmbedder(env: EmbedderEnv): Embedder {
  const provider = (env.EMBEDDINGS_PROVIDER || "auto") as EmbeddingProvider;
  const useBedrock = provider === "bedrock" || (provider === "auto" && hasAwsCredentials(env));
  if (provider !== "auto" && provider !== "bedrock" && provider !== "dev-hash") {
    throw new Error(`Unknown EMBEDDINGS_PROVIDER "${provider}"`);
  }
  if (!useBedrock) return new DevHashEmbedder();
  if (!env.AWS_REGION) throw new Error("AWS_REGION must be set for Bedrock embeddings (eu-west-2 for the UK cell).");
  return new BedrockTitanEmbedder({ region: env.AWS_REGION, modelId: env.BEDROCK_EMBEDDING_MODEL_ID });
}

/** pgvector text format. */
export function toPgVector(v: number[]): string {
  return `[${v.map((x) => (Number.isFinite(x) ? x.toFixed(7) : "0")).join(",")}]`;
}
