import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { channelSecret } from "@chairside/media";

const dispatched: Array<Record<string, unknown>> = [];
const recorded: string[][] = [];
const SECRET = "server-secret";

vi.mock("@/lib/jobs", () => ({ dispatch: vi.fn(async (_n: string, d: Record<string, unknown>) => void dispatched.push(d)), registerInlineJob: vi.fn() }));
vi.mock("@/lib/ingest", () => ({ JOB_EVENTS: { connectionChanged: "cloud/connection.changed" } }));
vi.mock("@/lib/push", () => ({
  webhookServerSecret: () => SECRET,
  recordNotification: vi.fn(async (ids: string[]) => void recorded.push(ids)),
  connectionsForDropboxAccounts: vi.fn(async (accounts: string[]) => (accounts.includes("dbid:AAH4f99T0taONIb-OurWxbNQ6ywGRopQngc") ? ["conn-dbx"] : [])),
  connectionForChannel: vi.fn(async (id: string) => (id === "chan-0000aaaa" ? { id: "conn-g", provider: "google_drive" } : null)),
  connectionForGraphSubscription: vi.fn(async (id: string) => (id === "sub-00001111" ? { id: "conn-o", channelId: "ours-1234" } : null)),
}));

const dropbox = await import("../src/app/api/webhooks/cloud/dropbox/route");
const google = await import("../src/app/api/webhooks/cloud/google/route");
const onedrive = await import("../src/app/api/webhooks/cloud/onedrive/route");

const url = (p: string) => `https://app.example${p}`;

beforeEach(() => {
  dispatched.length = 0;
  recorded.length = 0;
  process.env.DROPBOX_CLIENT_SECRET = "dbx-app-secret";
});

describe("Dropbox webhook", () => {
  const body = JSON.stringify({ list_folder: { accounts: ["dbid:AAH4f99T0taONIb-OurWxbNQ6ywGRopQngc"] }, delta: { users: [1] } });
  const sign = (b: string, s = "dbx-app-secret") => createHmac("sha256", s).update(b).digest("hex");

  it("echoes the verification challenge as plain text", async () => {
    const res = await dropbox.GET(new NextRequest(url("/api/webhooks/cloud/dropbox?challenge=abc123")));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("abc123");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await dropbox.GET(new NextRequest(url("/api/webhooks/cloud/dropbox?challenge=<script>")))).status).toBe(400);
  });

  it("rejects unsigned, mis-signed and unconfigured requests without doing anything", async () => {
    const post = (sig: string | null) => dropbox.POST(new NextRequest(url("/api/webhooks/cloud/dropbox"), { method: "POST", body, headers: sig ? { "x-dropbox-signature": sig } : {} }));
    expect((await post(null)).status).toBe(401);
    expect((await post(sign(body, "wrong"))).status).toBe(401);
    delete process.env.DROPBOX_CLIENT_SECRET;
    expect((await post(sign(body))).status).toBe(401);
    expect(dispatched).toHaveLength(0);
  });

  it("routes a signed notification to the right connection once", async () => {
    const res = await dropbox.POST(new NextRequest(url("/api/webhooks/cloud/dropbox"), { method: "POST", body, headers: { "x-dropbox-signature": sign(body) } }));
    expect(res.status).toBe(200);
    expect(recorded).toEqual([["conn-dbx"]]);
    expect(dispatched).toEqual([{ connectionId: "conn-dbx" }]);
  });
});

describe("Google Drive webhook", () => {
  const post = (h: Record<string, string>) => google.POST(new NextRequest(url("/api/webhooks/cloud/google"), { method: "POST", headers: h }));
  const good = { "x-goog-channel-id": "chan-0000aaaa", "x-goog-channel-token": channelSecret(SECRET, "chan-0000aaaa") };

  it("rejects a wrong or missing channel token", async () => {
    expect((await post({ ...good, "x-goog-channel-token": "forged", "x-goog-resource-state": "change" })).status).toBe(401);
    expect((await post({ "x-goog-channel-id": "chan-0000aaaa", "x-goog-resource-state": "change" })).status).toBe(401);
    expect((await post({})).status).toBe(400);
    expect(dispatched).toHaveLength(0);
  });

  it("ignores the opening sync handshake and acknowledges unknown channels", async () => {
    expect((await post({ ...good, "x-goog-resource-state": "sync" })).status).toBe(200);
    const other = { "x-goog-channel-id": "chan-9999zzzz", "x-goog-channel-token": channelSecret(SECRET, "chan-9999zzzz"), "x-goog-resource-state": "change" };
    expect((await post(other)).status).toBe(200);
    expect(dispatched).toHaveLength(0);
  });

  it("dispatches a sync on a real change", async () => {
    expect((await post({ ...good, "x-goog-resource-state": "change" })).status).toBe(200);
    expect(dispatched).toEqual([{ connectionId: "conn-g" }]);
  });
});

describe("OneDrive webhook", () => {
  it("echoes the subscription validation token", async () => {
    const res = await onedrive.POST(new NextRequest(url("/api/webhooks/cloud/onedrive?validationToken=Validation%3A%20Testing"), { method: "POST" }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("Validation: Testing");
  });

  it("rejects a forged clientState and accepts ours", async () => {
    const post = (clientState: string) =>
      onedrive.POST(new NextRequest(url("/api/webhooks/cloud/onedrive"), { method: "POST", body: JSON.stringify({ value: [{ subscriptionId: "sub-00001111", clientState }] }) }));
    expect((await post("forged")).status).toBe(401);
    expect(dispatched).toHaveLength(0);
    expect((await post(channelSecret(SECRET, "ours-1234"))).status).toBe(202);
    expect(dispatched).toEqual([{ connectionId: "conn-o" }]);
  });

  it("rejects oversized and malformed bodies", async () => {
    const big = "x".repeat(300 * 1024);
    expect((await onedrive.POST(new NextRequest(url("/api/webhooks/cloud/onedrive"), { method: "POST", body: big }))).status).toBe(413);
    expect((await onedrive.POST(new NextRequest(url("/api/webhooks/cloud/onedrive"), { method: "POST", body: "{not json" }))).status).toBe(400);
  });
});
