import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Background automation health (post-Phase 5). Every scheduled job and webhook records a heartbeat;
 * Master Console combines heartbeats with which keys are configured, so nothing fails silently:
 * each automation reads Active, Fallback, Waiting on <ENV>, Overdue or Failing.
 */

export const AUTOMATIONS = ["cloud_webhook", "cloud_poll", "channel_renewal", "daily_cron", "job_queue", "social_publish", "weekly_autopilot", "video_pipeline", "vision", "enquiry_retention"] as const;
export type AutomationName = (typeof AUTOMATIONS)[number];

export interface Heartbeat {
  name: string;
  last_ok_at: string | null;
  last_error_at: string | null;
  last_error: string | null;
  last_detail?: unknown;
}

export type AutomationState = "active" | "fallback" | "waiting" | "overdue" | "failing" | "not_run_yet" | "on_demand";

export interface AutomationStatus {
  name: AutomationName;
  label: string;
  state: AutomationState;
  /** Env vars still missing for the full (not fallback) behaviour. Names only, never values. */
  missing: string[];
  schedule: string;
  lastOk: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  note: string;
}

type Env = Record<string, string | undefined>;
const set = (env: Env, k: string) => Boolean(env[k]?.trim());
const MIN = 60_000;

/** Pure: env + heartbeats + now → what's running. Unit-tested. */
export function automationStatuses(env: Env, beats: Heartbeat[], now = new Date()): AutomationStatus[] {
  const beat = new Map(beats.map((b) => [b.name, b]));
  const inngest = (set(env, "INNGEST_EVENT_KEY") && set(env, "INNGEST_SIGNING_KEY")) || env.INNGEST_DEV === "1";
  const cron = set(env, "CRON_SECRET");
  const webhookSecret = set(env, "CLOUD_WEBHOOK_SECRET") || set(env, "VAULT_MASTER_KEY");
  const providers = [
    ["Dropbox", "DROPBOX_CLIENT_ID", "DROPBOX_CLIENT_SECRET"],
    ["Google Drive", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
    ["OneDrive", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"],
  ].filter(([, a, b]) => set(env, a) && set(env, b));
  const social = set(env, "AYRSHARE_API_KEY");

  const out: AutomationStatus[] = [];
  const add = (
    name: AutomationName,
    label: string,
    o: { configured: boolean; fallback?: boolean; missing: string[]; everyMin: number | null; schedule: string; note: string },
  ) => {
    const b = beat.get(name);
    const lastOk = b?.last_ok_at ?? null;
    const lastErrorAt = b?.last_error_at ?? null;
    const failing = Boolean(lastErrorAt && (!lastOk || Date.parse(lastErrorAt) > Date.parse(lastOk)));
    let state: AutomationState;
    if (!o.configured && !o.fallback) state = "waiting";
    else if (failing) state = "failing";
    else if (o.everyMin === null) state = o.fallback && !o.configured ? "fallback" : lastOk ? "active" : "on_demand";
    else if (!lastOk) state = "not_run_yet";
    else if (now.getTime() - Date.parse(lastOk) > o.everyMin * 3 * MIN) state = "overdue";
    else state = o.configured ? "active" : "fallback";
    out.push({ name, label, state, missing: o.missing, schedule: o.schedule, lastOk, lastError: failing ? (b?.last_error ?? "Unknown error") : null, lastErrorAt: failing ? lastErrorAt : null, note: o.note });
  };

  add("job_queue", "Job queue (Inngest)", {
    configured: inngest,
    fallback: true,
    missing: inngest ? [] : ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY"],
    everyMin: null,
    schedule: inngest ? "Events, retried with backoff" : "Inline: jobs run inside the request that starts them",
    note: inngest ? "Background jobs and the 5-minute schedules run on Inngest." : "Works, but long imports run in the request and nothing runs between visits except the daily cron.",
  });
  add("cloud_webhook", "Cloud push notifications", {
    configured: webhookSecret && providers.length > 0,
    missing: [...(webhookSecret ? [] : ["CLOUD_WEBHOOK_SECRET (or VAULT_MASTER_KEY)"]), ...(providers.length ? [] : ["DROPBOX_/GOOGLE_/MICROSOFT_CLIENT_ID + _SECRET"])],
    everyMin: null,
    schedule: "Instant, when a file lands",
    note: providers.length ? `Providers with app keys: ${providers.map((p) => p[0]).join(", ")}.` : "No cloud provider app keys yet; only the sandbox provider can be connected.",
  });
  add("cloud_poll", "Folder poll + retries", {
    configured: inngest || cron,
    missing: inngest || cron ? [] : ["INNGEST_EVENT_KEY + INNGEST_SIGNING_KEY, or CRON_SECRET"],
    everyMin: inngest ? 5 : 24 * 60,
    schedule: inngest ? "Every 5 minutes" : cron ? "Daily 05:40 UTC (Vercel cron)" : "Not scheduled",
    note: "Safety net for missed notifications; also retries failed files and starts held campaigns. Founder can run it now.",
  });
  add("channel_renewal", "Push channel renewal + quota", {
    configured: inngest || cron,
    missing: inngest || cron ? [] : ["INNGEST_EVENT_KEY + INNGEST_SIGNING_KEY, or CRON_SECRET"],
    everyMin: inngest ? 60 : 24 * 60,
    schedule: inngest ? "Hourly" : cron ? "Daily (Vercel cron)" : "Not scheduled",
    note: "Google channels expire within a day and Microsoft subscriptions within ~3 days; renewal keeps instant sync alive.",
  });
  add("daily_cron", "Daily cron", {
    configured: cron,
    missing: cron ? [] : ["CRON_SECRET"],
    everyMin: 24 * 60,
    schedule: "Daily 05:40 UTC",
    note: "Vercel calls /api/cron/cloud with the secret; without it the route refuses every call.",
  });
  add("enquiry_retention", "Enquiry contact retention", {
    configured: cron || inngest,
    missing: cron || inngest ? [] : ["CRON_SECRET"],
    everyMin: 24 * 60,
    schedule: "Daily, with the cron",
    note: "Erases enquiry contact details 60 days after a closed outcome and 180 days after the last update if still open.",
  });
  add("social_publish", "Scheduled social posts", {
    configured: social && inngest,
    fallback: social,
    missing: [...(social ? [] : ["AYRSHARE_API_KEY"]), ...(inngest ? [] : ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY"])],
    everyMin: social && inngest ? 5 : null,
    schedule: inngest ? "Every 5 minutes" : "When the Studio or Schedule page is opened",
    note: social ? "Publishing through Ayrshare." : "Sandbox: posts are marked as published without leaving Arc.",
  });
  add("weekly_autopilot", "Weekly Autopilot pack", {
    configured: inngest,
    missing: inngest ? [] : ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY"],
    everyMin: 7 * 24 * 60,
    schedule: "Mondays 07:15 UK time",
    note: "Practices can still run a weekly pack by hand from the Studio.",
  });
  add("video_pipeline", "Video processing", {
    configured: set(env, "FFMPEG_PATH"),
    missing: set(env, "FFMPEG_PATH") ? [] : ["FFMPEG_PATH"],
    everyMin: null,
    schedule: "Per video",
    note: "Without it, videos wait safely in the queue (photos and Reel shot plans still work).",
  });
  add("vision", "Photo classification (Bedrock)", {
    configured: (set(env, "AWS_ACCESS_KEY_ID") && set(env, "AWS_SECRET_ACCESS_KEY")) || set(env, "AWS_ROLE_ARN"),
    fallback: true,
    missing: (set(env, "AWS_ACCESS_KEY_ID") && set(env, "AWS_SECRET_ACCESS_KEY")) || set(env, "AWS_ROLE_ARN") ? [] : ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"],
    everyMin: null,
    schedule: "Per photo",
    note: "Fallback: file and folder names only (anything unclear is treated as clinical).",
  });
  return out;
}

/** Best-effort: a heartbeat must never break the job it describes. */
export async function recordHeartbeat(name: AutomationName, ok: boolean, detailOrError?: unknown): Promise<void> {
  try {
    const now = new Date().toISOString();
    const row: Record<string, unknown> = ok
      ? { name, last_ok_at: now, last_detail: detailOrError === undefined ? null : JSON.parse(JSON.stringify(detailOrError)), updated_at: now }
      : { name, last_error_at: now, last_error: String((detailOrError as Error)?.message ?? detailOrError ?? "error").slice(0, 500), updated_at: now };
    await createAdminClient().from("ops_heartbeats").upsert(row, { onConflict: "name" });
  } catch {
    // ignore
  }
}

/** Run a job and record its heartbeat (success detail or error), rethrowing errors. */
export async function withHeartbeat<T>(name: AutomationName, fn: () => Promise<T>): Promise<T> {
  try {
    const r = await fn();
    await recordHeartbeat(name, true, r);
    return r;
  } catch (err) {
    await recordHeartbeat(name, false, err);
    throw err;
  }
}

export async function loadHeartbeats(): Promise<Heartbeat[]> {
  const { data } = await createAdminClient().from("ops_heartbeats").select("name, last_ok_at, last_error_at, last_error, last_detail");
  return (data ?? []) as Heartbeat[];
}
