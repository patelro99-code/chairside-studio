import { JOB_EVENTS, pollAll, processJob, syncConnection, syncMapping, type Trigger } from "@/lib/ingest";
import { withHeartbeat } from "@/lib/ops";
import { renewDueChannels } from "@/lib/push";
import { inngest } from "./client";

/** A burst of webhooks for one account collapses into one sync, 15 s after the last. */
export const cloudConnectionChanged = inngest.createFunction(
  { id: "cloud-connection-changed", name: "Cloud: notification → sync", triggers: [{ event: JOB_EVENTS.connectionChanged }], debounce: { key: "event.data.connectionId", period: "15s" }, retries: 2 },
  async ({ event, step }) => step.run("sync", () => syncConnection(String(event.data.connectionId), "webhook")),
);

export const cloudMappingSync = inngest.createFunction(
  { id: "cloud-mapping-sync", name: "Cloud: sync one folder", triggers: [{ event: JOB_EVENTS.mappingSync }], concurrency: [{ key: "event.data.mappingId", limit: 1 }], retries: 2 },
  async ({ event, step }) => step.run("sync", () => syncMapping(String(event.data.mappingId), (event.data.trigger as Trigger) ?? "force_sync")),
);

/** Our own retry schedule (with backoff) lives in the job row, so Inngest doesn't retry on top. */
export const ingestionJobProcess = inngest.createFunction(
  { id: "ingestion-job-process", name: "Ingestion: process one file", triggers: [{ event: JOB_EVENTS.processJob }], concurrency: [{ limit: 4 }, { key: "event.data.jobId", limit: 1 }], retries: 0 },
  async ({ event, step }) => step.run("process", () => processJob(String(event.data.jobId))),
);

export const cloudPoll = inngest.createFunction(
  { id: "watch-folder-sync", name: "Cloud: 5-minute fallback poll + retries", triggers: [{ cron: "*/5 * * * *" }], retries: 1, concurrency: [{ limit: 1 }] },
  async ({ step }) => step.run("poll", () => withHeartbeat("cloud_poll", () => pollAll())),
);

export const cloudPushRenewal = inngest.createFunction(
  { id: "cloud-push-renewal", name: "Cloud: renew push channels + quota", triggers: [{ cron: "23 * * * *" }], retries: 1, concurrency: [{ limit: 1 }] },
  async ({ step }) => step.run("renew", () => withHeartbeat("channel_renewal", () => renewDueChannels())),
);
