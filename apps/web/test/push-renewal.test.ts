import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "./fake-db";

let db: FakeDb;
const calls: string[] = [];
let expires = new Date(Date.now() + 5 * 86_400_000).toISOString();

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
vi.mock("@/lib/cloud", () => ({ connectionToken: vi.fn(async () => ({ token: "t", provider: "google_drive", live: true })) }));
vi.mock("@/lib/app-url", () => ({ appUrl: () => "https://app.example" }));
vi.mock("@chairside/media", async (orig) => {
  const actual = await orig<typeof import("@chairside/media")>();
  return {
    ...actual,
    pushOps: () => ({
      accountId: async () => "perm-1",
      quota: async () => ({ usedBytes: 750, totalBytes: 1000 }),
      subscribe: async (_t: string, p: { channelId: string; address: string; secret: string }) => {
        calls.push(`subscribe ${p.address}`);
        expect(p.secret).toBe(actual.channelSecret("srv", p.channelId));
        return { kind: "google_channel", channelId: p.channelId, resourceId: "res-new", expiresAt: new Date(Date.now() + 6 * 86_400_000).toISOString() };
      },
      renew: async () => null,
      unsubscribe: async (_t: string, s: { channelId: string }) => void calls.push(`stop ${s.channelId}`),
    }),
  };
});

process.env.CLOUD_WEBHOOK_SECRET = "srv";
const { ensurePush, renewDueChannels, pushKeyHash } = await import("../src/lib/push");

beforeEach(() => {
  calls.length = 0;
  db = fakeDb({
    cloud_connections: [
      {
        id: "conn-g",
        provider: "google_drive",
        live: true,
        status: "active",
        push_status: "live",
        webhook: { kind: "google_channel", channelId: "old-chan", resourceId: "res-old", expiresAt: expires },
        folder_mappings: [{ id: "m1", enabled: true }],
      },
    ],
  });
});

describe("Google channel renewal", () => {
  it("leaves a healthy channel alone but refreshes quota", async () => {
    expires = new Date(Date.now() + 5 * 86_400_000).toISOString();
    db.tables.cloud_connections[0].webhook = { kind: "google_channel", channelId: "old-chan", resourceId: "res-old", expiresAt: expires };
    const r = await renewDueChannels();
    expect(r).toEqual({ renewed: 0, quota: 1 });
    expect(calls).toEqual([]);
    expect(db.tables.cloud_connections[0]).toMatchObject({ quota_used_bytes: 750, quota_total_bytes: 1000 });
  });

  it("replaces a channel that expires within 36 hours: stop old, open new", async () => {
    db.tables.cloud_connections[0].webhook = { kind: "google_channel", channelId: "old-chan", resourceId: "res-old", expiresAt: new Date(Date.now() + 12 * 3600_000).toISOString() };
    const r = await renewDueChannels();
    expect(r.renewed).toBe(1);
    expect(calls).toEqual(["stop old-chan", "subscribe https://app.example/api/webhooks/cloud/google"]);
    const c = db.tables.cloud_connections[0];
    expect(c.push_status).toBe("live");
    expect((c.webhook as { channelId: string }).channelId).not.toBe("old-chan");
    expect(Date.parse(String(c.push_expires_at))).toBeGreaterThan(Date.now() + 5 * 86_400_000);
    expect(c.push_key_hash).toBe(pushKeyHash("google_drive", "perm-1"));
  });

  it("falls back to polling, not failure, when push can't be set up", async () => {
    const cloud = await import("@/lib/cloud");
    vi.mocked(cloud.connectionToken).mockRejectedValueOnce(new Error("Cloud sign-in expired"));
    const r = await ensurePush("conn-g", { force: true });
    expect(r).toMatchObject({ status: "error" });
    expect(db.tables.cloud_connections[0]).toMatchObject({ push_status: "error" });
  });

  it("sandbox connections poll only", async () => {
    db.tables.cloud_connections.push({ id: "conn-s", provider: "sandbox", live: false, status: "active", push_status: "off", webhook: {} });
    expect(await ensurePush("conn-s")).toEqual({ status: "polling_only" });
  });
});
