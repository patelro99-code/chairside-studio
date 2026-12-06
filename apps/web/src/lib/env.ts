import { z } from "zod";

/** Public values, safe in the browser bundle. */
export const publicEnv = z
  .object({
    NEXT_PUBLIC_SUPABASE_URL: z.url(),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  })
  .parse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });

const serverSchema = z.object({
  SUPABASE_SECRET_KEY: z.string().min(20).optional(),
  EMBEDDINGS_PROVIDER: z.enum(["auto", "bedrock", "dev-hash"]).default("auto"),
  AWS_REGION: z.string().default("eu-west-2"),
  BEDROCK_EMBEDDING_MODEL_ID: z.string().default("amazon.titan-embed-text-v2:0"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

let cached: z.infer<typeof serverSchema> | null = null;

/** Server-only values. Call inside server code paths only. */
export function serverEnv(): z.infer<typeof serverSchema> {
  if (typeof window !== "undefined") throw new Error("serverEnv() called in the browser");
  cached ??= serverSchema.parse(process.env);
  return cached;
}
