import { z } from "zod";
import { embedNextBatch, markFailed, markReady, prepareChunks } from "@/lib/kb/pipeline";
import { inngest, KB_DOCUMENT_UPLOADED } from "./client";

const payload = z.object({ documentId: z.uuid() });

/** Safety cap: 2,000 batches x 32 chunks = 64,000 chunks per document. */
const MAX_BATCHES = 2000;

export const ingestDocument = inngest.createFunction(
  {
    id: "kb-ingest-document",
    name: "Knowledge base: ingest document",
    triggers: [{ event: KB_DOCUMENT_UPLOADED }],
    // One run per document at a time; at most 2 documents in parallel.
    concurrency: [{ limit: 1, key: "event.data.documentId" }, { limit: 2 }],
    retries: 3,
    onFailure: async ({ event, error }) => {
      const parsed = payload.safeParse(event.data.event.data);
      if (parsed.success) await markFailed(parsed.data.documentId, error.message);
    },
  },
  async ({ event, step }) => {
    const { documentId } = payload.parse(event.data);

    const prepared = await step.run("extract-and-chunk", () => prepareChunks(documentId));

    let embedded = 0;
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const n = await step.run(`embed-batch-${batch}`, () => embedNextBatch(documentId));
      if (n === 0) break;
      embedded += n;
    }

    await step.run("mark-ready", () => markReady(documentId));
    return { documentId, chunks: prepared.chunkCount, embedded };
  },
);

export const functions = [ingestDocument];
