import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";
import { chunkSections, DevHashEmbedder, embeddingInput, extractDocument, toPgVector } from "@chairside/rag";

const MIGRATIONS_DIR = join(import.meta.dirname, "../../../supabase/migrations");

let db: PGlite;

async function seminarPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = [
    ["Dental implants", "Osseointegration is bone bonding to the implant.", "It typically takes three to six months."],
    ["Aftercare", "Eat soft foods for the first few days.", "Rinse gently with warm salt water."],
    ["Maintenance", "Use interdental brushes around the implant crown.", "Attend regular reviews."],
  ];
  for (const lines of pages) {
    const page = pdf.addPage([595, 842]);
    lines.forEach((l, i) => page.drawText(l, { x: 50, y: 780 - i * 20, size: 12, font }));
  }
  return pdf.save();
}

beforeAll(async () => {
  db = new PGlite({ extensions: { vector } });
  await db.exec(readFileSync(join(import.meta.dirname, "supabase-shim.sql"), "utf8"));
  for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
  }
});

describe("ingestion pipeline end to end (PDF -> chunks -> vectors -> search)", () => {
  it("indexes a seminar PDF and retrieves the right page", async () => {
    const extracted = await extractDocument(await seminarPdf(), "pdf");
    // Force one chunk per page so the test can check page-level retrieval.
    const chunks = chunkSections(extracted.sections, { targetTokens: 30, overlapTokens: 0, minTokens: 1 });
    expect(chunks.map((c) => c.location)).toEqual([{ page: 1 }, { page: 2 }, { page: 3 }]);

    const embedder = new DevHashEmbedder();
    const title = "Test seminar: implants";
    const vectors = await embedder.embed(chunks.map((c) => embeddingInput(title, c.heading, c.content)));

    const { rows } = await db.query<{ id: string }>(
      `insert into kb.documents (title, source_type, original_filename, mime_type, storage_path, byte_size, sha256, status, embedding_model)
       values ($1, 'pdf', 'seminar.pdf', 'application/pdf', 'x/seminar.pdf', 1234, $2, 'ready', $3) returning id`,
      [title, "b".repeat(64), embedder.model],
    );
    for (const [i, c] of chunks.entries()) {
      await db.query(
        `insert into kb.chunks (document_id, chunk_index, content, heading, location, token_estimate, embedding)
         values ($1, $2, $3, $4, $5, $6, $7::extensions.vector)`,
        [rows[0].id, c.chunkIndex, c.content, c.heading, c.location, c.tokenEstimate, toPgVector(vectors[i])],
      );
    }

    const [q] = await embedder.embed(["How long does osseointegration take?"]);
    const hits = await db.query<{ location: { page: number }; content: string }>(
      `select location, content from kb.match_chunks($1::extensions.vector, 3, 0.0)`,
      [toPgVector(q)],
    );
    expect(hits.rows[0].location).toEqual({ page: 1 });
    expect(hits.rows[0].content).toMatch(/three to six months/);
  });
});
