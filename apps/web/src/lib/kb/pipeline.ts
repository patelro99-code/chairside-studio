import "server-only";
import { createHash } from "node:crypto";
import {
  chunkSections,
  createEmbedder,
  embeddingInput,
  extractDocument,
  toPgVector,
  type SourceType,
} from "@chairside/rag";
import { serverEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";

export const KB_BUCKET = "kb-source";
export const EMBED_BATCH_SIZE = 32;
const INSERT_BATCH_SIZE = 200;

interface KbDocumentRow {
  id: string;
  title: string;
  source_type: SourceType;
  storage_path: string;
  sha256: string;
}

function kb() {
  return createAdminClient().schema("kb");
}

async function loadDocument(documentId: string): Promise<KbDocumentRow> {
  const { data, error } = await kb()
    .from("documents")
    .select("id, title, source_type, storage_path, sha256")
    .eq("id", documentId)
    .single();
  if (error || !data) throw new Error(`Document ${documentId} not found: ${error?.message ?? "no row"}`);
  return data as KbDocumentRow;
}

/**
 * Step 1: download the source file, check its hash, extract text, chunk it and
 * store the chunks without embeddings. Safe to re-run: old chunks are replaced.
 */
export async function prepareChunks(documentId: string): Promise<{ chunkCount: number; pageCount: number | null }> {
  const doc = await loadDocument(documentId);
  const env = serverEnv();
  const embedder = createEmbedder(env);

  await kb()
    .from("documents")
    .update({ status: "processing", error: null, embedded_count: 0, embedding_model: embedder.model })
    .eq("id", documentId);

  const { data: blob, error: dlError } = await createAdminClient().storage.from(KB_BUCKET).download(doc.storage_path);
  if (dlError || !blob) throw new Error(`Could not download ${doc.storage_path}: ${dlError?.message}`);
  const bytes = new Uint8Array(await blob.arrayBuffer());

  const actualHash = createHash("sha256").update(bytes).digest("hex");
  if (actualHash !== doc.sha256) {
    throw new Error("The stored file does not match the fingerprint recorded at upload. Upload it again.");
  }

  const extracted = await extractDocument(bytes, doc.source_type);
  const chunks = chunkSections(extracted.sections);
  if (chunks.length === 0) throw new Error("No usable text was found in this file.");

  const { error: delError } = await kb().from("chunks").delete().eq("document_id", documentId);
  if (delError) throw new Error(`Could not clear old chunks: ${delError.message}`);

  for (let i = 0; i < chunks.length; i += INSERT_BATCH_SIZE) {
    const rows = chunks.slice(i, i + INSERT_BATCH_SIZE).map((c) => ({
      document_id: documentId,
      chunk_index: c.chunkIndex,
      content: c.content,
      heading: c.heading,
      location: c.location,
      token_estimate: c.tokenEstimate,
    }));
    const { error } = await kb().from("chunks").insert(rows);
    if (error) throw new Error(`Could not store chunks: ${error.message}`);
  }

  await kb()
    .from("documents")
    .update({ chunk_count: chunks.length, page_count: extracted.pageCount })
    .eq("id", documentId);

  return { chunkCount: chunks.length, pageCount: extracted.pageCount };
}

/**
 * Step 2 (repeated): embed the next batch of chunks that have no vector yet.
 * Returns how many were embedded; 0 means the document is fully embedded.
 */
export async function embedNextBatch(documentId: string): Promise<number> {
  const doc = await loadDocument(documentId);
  const embedder = createEmbedder(serverEnv());

  const { data: pending, error } = await kb()
    .from("chunks")
    .select("id, content, heading")
    .eq("document_id", documentId)
    .is("embedding", null)
    .order("chunk_index")
    .limit(EMBED_BATCH_SIZE);
  if (error) throw new Error(`Could not read chunks: ${error.message}`);
  if (!pending || pending.length === 0) return 0;

  const vectors = await embedder.embed(
    pending.map((c) => embeddingInput(doc.title, c.heading as string | null, c.content as string)),
  );

  await Promise.all(
    pending.map(async (c, i) => {
      const { error: upError } = await kb()
        .from("chunks")
        .update({ embedding: toPgVector(vectors[i]) })
        .eq("id", c.id);
      if (upError) throw new Error(`Could not store embedding for chunk ${c.id}: ${upError.message}`);
    }),
  );

  const { count } = await kb()
    .from("chunks")
    .select("id", { count: "exact", head: true })
    .eq("document_id", documentId)
    .not("embedding", "is", null);
  await kb().from("documents").update({ embedded_count: count ?? 0 }).eq("id", documentId);

  return pending.length;
}

export async function markReady(documentId: string): Promise<void> {
  const { error } = await kb().from("documents").update({ status: "ready", error: null }).eq("id", documentId);
  if (error) throw new Error(error.message);
}

export async function markFailed(documentId: string, message: string): Promise<void> {
  await kb()
    .from("documents")
    .update({ status: "failed", error: message.slice(0, 1000) })
    .eq("id", documentId);
}

export interface KbMatch {
  chunk_id: number;
  document_id: string;
  document_title: string;
  topic: string | null;
  evidence_level: string | null;
  heading: string | null;
  location: Record<string, unknown>;
  content: string;
  similarity: number;
}

/** Server-only similarity search over the knowledge base. */
export async function searchKnowledgeBase(
  query: string,
  opts: { matchCount?: number; minSimilarity?: number; topic?: string | null } = {},
): Promise<KbMatch[]> {
  const embedder = createEmbedder(serverEnv());
  const [vector] = await embedder.embed([query]);
  const { data, error } = await kb().rpc("match_chunks", {
    query_embedding: toPgVector(vector),
    match_count: opts.matchCount ?? 8,
    min_similarity: opts.minSimilarity ?? 0.2,
    filter_topic: opts.topic ?? null,
  });
  if (error) throw new Error(`Search failed: ${error.message}`);
  return (data ?? []) as KbMatch[];
}
