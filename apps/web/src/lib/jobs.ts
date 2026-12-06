import "server-only";
import { after } from "next/server";
import { inngest } from "@/inngest/client";
import { inngestConfigured } from "@/lib/integrations";

type InlineHandler = (data: Record<string, unknown>) => Promise<void>;

const inlineHandlers = new Map<string, InlineHandler>();

/** Register the sandbox (inline) implementation of a background job. */
export function registerInlineJob(name: string, handler: InlineHandler): void {
  inlineHandlers.set(name, handler);
}

/**
 * Queue a background job. With Inngest configured the event goes to Inngest
 * (durable, retried). Without it, the job runs in this function invocation
 * after the response is sent (Vercel keeps it alive up to maxDuration).
 * Payloads carry record IDs only.
 */
export async function dispatch(name: string, data: Record<string, unknown>): Promise<"queued" | "inline"> {
  if (inngestConfigured()) {
    await inngest.send({ name, data });
    return "queued";
  }
  const handler = inlineHandlers.get(name);
  if (!handler) throw new Error(`No inline handler registered for job "${name}"`);
  after(async () => {
    try {
      await handler(data);
    } catch (err) {
      console.error(`[jobs] inline job ${name} failed`, err);
    }
  });
  return "inline";
}
