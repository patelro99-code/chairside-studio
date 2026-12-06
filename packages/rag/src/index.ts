export * from "./types";
export { detectSourceType, extractDocument, normaliseWhitespace, MIME_BY_SOURCE } from "./extract";
export { chunkSections, estimateTokens, type ChunkOptions } from "./chunk";
export {
  BedrockTitanEmbedder,
  DevHashEmbedder,
  createEmbedder,
  hasAwsCredentials,
  toPgVector,
  EMBEDDING_DIMENSIONS,
  type Embedder,
  type EmbeddingProvider,
  type EmbedderEnv,
} from "./embed";

/** Text sent to the embedding model: document context + passage. Stored content stays clean. */
export function embeddingInput(documentTitle: string, heading: string | null, content: string): string {
  return [documentTitle, heading, content].filter(Boolean).join("\n");
}
