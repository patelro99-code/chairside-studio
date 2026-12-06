import { Inngest } from "inngest";

/**
 * Local development: run `npx inngest-cli@latest dev` and set INNGEST_DEV=1.
 * Production: set INNGEST_EVENT_KEY and INNGEST_SIGNING_KEY from your Inngest app.
 * Event payloads carry record IDs only, never document text or patient data.
 */
export const inngest = new Inngest({ id: "chairside-studio" });

export const KB_DOCUMENT_UPLOADED = "kb/document.uploaded";
