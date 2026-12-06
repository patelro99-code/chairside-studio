import "server-only";
import { KB_DOCUMENT_UPLOADED } from "@/inngest/client";
import { registerInlineJob } from "@/lib/jobs";
import { embedNextBatch, markFailed, markReady, prepareChunks } from "./pipeline";

/** Same steps as the Inngest function, run inline in sandbox mode. */
export async function ingestInline(documentId: string): Promise<void> {
  try {
    await prepareChunks(documentId);
    for (let i = 0; i < 2000; i++) {
      if ((await embedNextBatch(documentId)) === 0) break;
    }
    await markReady(documentId);
  } catch (err) {
    await markFailed(documentId, (err as Error).message);
    throw err;
  }
}

registerInlineJob(KB_DOCUMENT_UPLOADED, async (data) => {
  await ingestInline(String(data.documentId));
});
