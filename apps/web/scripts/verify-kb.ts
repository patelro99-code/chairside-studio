/**
 * Check the knowledge base after an upload: status, chunk/embedding counts and
 * a sample similarity search, using the same embedder settings as the app.
 *
 *   pnpm --filter web verify:kb
 *   pnpm --filter web verify:kb -- "How long does osseointegration take?"
 */
import { createEmbedder, embeddingInput, toPgVector } from "@chairside/rag";
import { adminClient } from "./_lib";

async function main() {
  const question = process.argv.slice(2).filter((a) => !a.startsWith("--")).join(" ") || "How long does osseointegration take?";
  const kb = adminClient().schema("kb");

  const { data: docs, error } = await kb
    .from("documents")
    .select("id, title, status, error, chunk_count, embedded_count, embedding_model")
    .order("created_at", { ascending: false });
  if (error) throw error;
  if (!docs?.length) {
    console.error("No documents yet. Upload one at http://localhost:3000/admin/knowledge");
    process.exit(1);
  }

  console.log("Documents:");
  for (const d of docs) {
    console.log(
      `  ${d.status === "ready" ? "✔" : d.status === "failed" ? "✖" : "…"} ${d.title}  [${d.status}]  ` +
        `${d.embedded_count}/${d.chunk_count} chunks embedded  ${d.embedding_model ?? ""}${d.error ? `\n      error: ${d.error}` : ""}`,
    );
  }

  const ready = docs.filter((d) => d.status === "ready");
  if (!ready.length) {
    console.error("\nNo document is ready yet. Is the Inngest dev server running?");
    process.exit(1);
  }

  const embedder = createEmbedder(process.env);
  const [vector] = await embedder.embed([embeddingInput("", null, question)]);
  const { data: hits, error: searchError } = await kb.rpc("match_chunks", {
    query_embedding: toPgVector(vector),
    match_count: 3,
    min_similarity: 0.05,
  });
  if (searchError) throw searchError;

  console.log(`\nTop passages for: "${question}"`);
  for (const h of hits ?? []) {
    console.log(`  ${h.similarity.toFixed(3)}  ${h.document_title}  ${JSON.stringify(h.location)}`);
    console.log(`         ${h.content.replace(/\s+/g, " ").slice(0, 160)}…`);
  }
  if (!hits?.length) {
    console.error("✖ No passages matched.");
    process.exit(1);
  }
  console.log("\n✔ Knowledge base is searchable.");
}

main().catch((err) => {
  console.error("✖", err.message ?? err);
  process.exit(1);
});
