import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "./fake-db";

let db: FakeDb;
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
let pollImpl: () => Promise<unknown> = async () => ({ listed: 2, queued: 1, videos: 0, retried: 0 });
vi.mock("@/lib/ingest", () => ({ pollAll: vi.fn(() => pollImpl()) }));
vi.mock("@/lib/push", () => ({ renewDueChannels: vi.fn(async () => ({ renewed: 1, quota: 0 })) }));

const { automationStatuses, recordHeartbeat, withHeartbeat } = await import("@/lib/ops");
const { GET } = await import("@/app/api/cron/cloud/route");

const NOW = new Date("2026-12-13T12:00:00Z");
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
const by = (rows: ReturnType<typeof automationStatuses>) => Object.fromEntries(rows.map((r) => [r.name, r]));

beforeEach(() => {
  db = fakeDb({ ops_heartbeats: [] }, { ops_heartbeats: ["name"] });
  pollImpl = async () => ({ listed: 2, queued: 1, videos: 0, retried: 0 });
});

describe("automation status (what's really running)", () => {
  it("with no keys at all (today's production) names exactly what's missing, and nothing claims to be active", () => {
    const s = by(automationStatuses({}, [], NOW));
    expect(s.job_queue).toMatchObject({ state: "fallback", missing: ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY"] });
    expect(s.cloud_poll).toMatchObject({ state: "waiting", missing: ["INNGEST_EVENT_KEY + INNGEST_SIGNING_KEY, or CRON_SECRET"] });
    expect(s.channel_renewal.state).toBe("waiting");
    expect(s.daily_cron).toMatchObject({ state: "waiting", missing: ["CRON_SECRET"] });
    expect(s.cloud_webhook.state).toBe("waiting");
    expect(s.video_pipeline).toMatchObject({ state: "waiting", missing: ["FFMPEG_PATH"] });
    expect(s.vision.state).toBe("fallback");
    expect(s.weekly_autopilot.state).toBe("waiting");
    expect(Object.values(s).some((r) => r.state === "active")).toBe(false);
  });

  it("daily cron only: poll runs daily, and is overdue after three missed days", () => {
    const env = { CRON_SECRET: "x" };
    expect(by(automationStatuses(env, [], NOW)).cloud_poll).toMatchObject({ state: "not_run_yet", schedule: "Daily 05:40 UTC (Vercel cron)" });
    expect(by(automationStatuses(env, [{ name: "cloud_poll", last_ok_at: ago(600), last_error_at: null, last_error: null }], NOW)).cloud_poll.state).toBe("active");
    expect(by(automationStatuses(env, [{ name: "cloud_poll", last_ok_at: ago(5 * 24 * 60), last_error_at: null, last_error: null }], NOW)).cloud_poll.state).toBe("overdue");
  });

  it("with Inngest: 5-minute poll, overdue after 15 minutes, failing when the last run errored", () => {
    const env = { INNGEST_EVENT_KEY: "e", INNGEST_SIGNING_KEY: "s", DROPBOX_CLIENT_ID: "d", DROPBOX_CLIENT_SECRET: "d", VAULT_MASTER_KEY: "v" };
    const ok = by(automationStatuses(env, [{ name: "cloud_poll", last_ok_at: ago(3), last_error_at: null, last_error: null }], NOW));
    expect(ok.cloud_poll).toMatchObject({ state: "active", schedule: "Every 5 minutes", missing: [] });
    expect(ok.job_queue.state).toBe("on_demand");
    expect(ok.cloud_webhook).toMatchObject({ state: "on_demand", note: expect.stringContaining("Dropbox") });
    expect(by(automationStatuses(env, [{ name: "cloud_poll", last_ok_at: ago(20), last_error_at: null, last_error: null }], NOW)).cloud_poll.state).toBe("overdue");
    const bad = by(automationStatuses(env, [{ name: "cloud_poll", last_ok_at: ago(9), last_error_at: ago(4), last_error: "Dropbox 503" }], NOW));
    expect(bad.cloud_poll).toMatchObject({ state: "failing", lastError: "Dropbox 503" });
  });

  it("never reveals env values", () => {
    const rows = automationStatuses({ CRON_SECRET: "super-secret-value", AYRSHARE_API_KEY: "ayr-key-123" }, [], NOW);
    expect(JSON.stringify(rows)).not.toMatch(/super-secret-value|ayr-key-123/);
  });
});

describe("heartbeats", () => {
  it("records success and failure, and rethrows the job's error", async () => {
    await withHeartbeat("cloud_poll", async () => ({ listed: 1 }));
    expect(db.tables.ops_heartbeats[0]).toMatchObject({ name: "cloud_poll", last_detail: { listed: 1 } });
    await expect(withHeartbeat("cloud_poll", async () => Promise.reject(new Error("token expired")))).rejects.toThrow("token expired");
    expect(db.tables.ops_heartbeats).toHaveLength(1);
    expect(db.tables.ops_heartbeats[0]).toMatchObject({ last_error: "token expired", last_detail: { listed: 1 } });
  });

  it("never breaks the job if the heartbeat can't be written", async () => {
    db.from = () => {
      throw new Error("db down");
    };
    await expect(recordHeartbeat("daily_cron", true)).resolves.toBeUndefined();
  });
});

describe("daily cron route", () => {
  const call = (auth?: string) => GET(new Request("https://x/api/cron/cloud", { headers: auth ? { authorization: auth } : {} }) as never);

  it("refuses without the secret (and when none is configured)", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect((await call("Bearer wrong!")).status).toBe(401);
    expect(db.tables.ops_heartbeats).toEqual([]);
    vi.unstubAllEnvs();
  });

  it("runs both steps and records heartbeats; one failing step is reported, not hidden", async () => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    expect((await call("Bearer s3cret")).status).toBe(200);
    expect(db.tables.ops_heartbeats.map((h) => h.name).sort()).toEqual(["channel_renewal", "cloud_poll", "daily_cron", "enquiry_retention"]);
    pollImpl = async () => Promise.reject(new Error("Dropbox 503"));
    const r = await call("Bearer s3cret");
    expect(r.status).toBe(500);
    expect(db.tables.ops_heartbeats.find((h) => h.name === "cloud_poll")).toMatchObject({ last_error: "Dropbox 503" });
    expect(db.tables.ops_heartbeats.find((h) => h.name === "channel_renewal")?.last_ok_at).toBeTruthy();
    expect(db.tables.ops_heartbeats.find((h) => h.name === "daily_cron")).toMatchObject({ last_error: "One or more steps failed" });
    vi.unstubAllEnvs();
  });
});
