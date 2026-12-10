import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  channelSecret,
  dropboxChangedAccounts,
  googleDrivePush,
  inferCaptureSource,
  isWatchableMedia,
  mediaTypeOf,
  needsRenewal,
  oneDrivePush,
  parseGoogleHeaders,
  parseGraphNotifications,
  pushOps,
  verifyChannelSecret,
  verifyDropboxSignature,
} from "../src/index";

function mock(routes: Array<[RegExp, number, unknown]>) {
  const calls: Array<{ url: string; method?: string; body?: string }> = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method, body: init?.body as string | undefined });
    const r = routes.find(([re]) => re.test(String(url)));
    if (!r) return new Response("{}", { status: 404 });
    return new Response(JSON.stringify(r[2]), { status: r[1] });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("webhook verification", () => {
  const body = JSON.stringify({ list_folder: { accounts: ["dbid:AAH4f99T0taONIb-OurWxbNQ6ywGRopQngc"] } });
  const sig = createHmac("sha256", "app-secret").update(body).digest("hex");

  it("accepts a correctly signed Dropbox body and rejects everything else", () => {
    expect(verifyDropboxSignature("app-secret", body, sig)).toBe(true);
    expect(verifyDropboxSignature("app-secret", body, sig.toUpperCase())).toBe(true);
    expect(verifyDropboxSignature("app-secret", `${body} `, sig)).toBe(false);
    expect(verifyDropboxSignature("other-secret", body, sig)).toBe(false);
    expect(verifyDropboxSignature("app-secret", body, null)).toBe(false);
    expect(verifyDropboxSignature("app-secret", body, "zz")).toBe(false);
    expect(verifyDropboxSignature("", body, sig)).toBe(false);
  });

  it("extracts only well-formed Dropbox account ids", () => {
    expect(dropboxChangedAccounts(JSON.parse(body))).toEqual(["dbid:AAH4f99T0taONIb-OurWxbNQ6ywGRopQngc"]);
    expect(dropboxChangedAccounts({ list_folder: { accounts: ["../../etc", 42, "dbid:short"] } })).toEqual([]);
    expect(dropboxChangedAccounts(null)).toEqual([]);
  });

  it("derives per-channel secrets and verifies them in constant time", () => {
    const s = channelSecret("server", "chan-12345678");
    expect(s).toBe(channelSecret("server", "chan-12345678"));
    expect(s).not.toBe(channelSecret("server", "chan-87654321"));
    expect(verifyChannelSecret("server", "chan-12345678", s)).toBe(true);
    expect(verifyChannelSecret("server", "chan-87654321", s)).toBe(false);
    expect(verifyChannelSecret("other", "chan-12345678", s)).toBe(false);
    expect(verifyChannelSecret("server", "chan-12345678", null)).toBe(false);
    expect(() => channelSecret("", "x")).toThrow(/secret/);
  });

  it("parses Google headers and Graph bodies defensively", () => {
    const h = new Headers({ "x-goog-channel-id": "c0ffee00-aaaa", "x-goog-resource-state": "change", "x-goog-channel-token": "tok", "x-goog-message-number": "7", "x-goog-resource-id": "r1" });
    expect(parseGoogleHeaders(h)).toEqual({ channelId: "c0ffee00-aaaa", token: "tok", resourceState: "change", resourceId: "r1", messageNumber: 7 });
    expect(parseGoogleHeaders(new Headers({ "x-goog-channel-id": "bad id!", "x-goog-resource-state": "change" }))).toBeNull();
    expect(parseGoogleHeaders(new Headers({}))).toBeNull();
    expect(parseGraphNotifications({ value: [{ subscriptionId: "sub-12345678", clientState: "s" }, { subscriptionId: "x" }, null] })).toEqual([{ subscriptionId: "sub-12345678", clientState: "s" }]);
    expect(parseGraphNotifications("nope")).toEqual([]);
  });
});

describe("channel renewal", () => {
  const now = Date.parse("2026-12-10T12:00:00Z");
  it("renews Google/Graph channels that are missing or within 36 h of expiry; never Dropbox", () => {
    expect(needsRenewal("google_drive", null, now)).toBe(true);
    expect(needsRenewal("google_drive", { channelId: "c", expiresAt: "2026-12-11T12:00:00Z" }, now)).toBe(true);
    expect(needsRenewal("google_drive", { channelId: "c", expiresAt: "2026-12-14T12:00:00Z" }, now)).toBe(false);
    expect(needsRenewal("onedrive", { channelId: "c", expiresAt: "2026-12-10T20:00:00Z" }, now)).toBe(true);
    expect(needsRenewal("dropbox", null, now)).toBe(false);
  });

  it("opens a Google changes channel with our id, address and secret, and stops it by resource id", async () => {
    const { f, calls } = mock([
      [/startPageToken/, 200, { startPageToken: "42" }],
      [/changes\/watch/, 200, { id: "chan-1", resourceId: "res-1", expiration: String(Date.parse("2026-12-16T00:00:00Z")) }],
      [/channels\/stop/, 200, {}],
    ]);
    const g = googleDrivePush(f);
    const s = await g.subscribe("t", { channelId: "chan-1", address: "https://x.example/api/webhooks/cloud/google", secret: "sek", days: 6 });
    expect(s).toMatchObject({ kind: "google_channel", channelId: "chan-1", resourceId: "res-1", expiresAt: "2026-12-16T00:00:00.000Z" });
    const watch = JSON.parse(calls[1].body!);
    expect(calls[1].url).toContain("pageToken=42");
    expect(watch).toMatchObject({ id: "chan-1", type: "web_hook", address: "https://x.example/api/webhooks/cloud/google", token: "sek" });
    expect(await g.renew("t", s, 6)).toBeNull();
    await g.unsubscribe("t", s);
    expect(JSON.parse(calls[2].body!)).toEqual({ id: "chan-1", resourceId: "res-1" });
  });

  it("creates, extends and resubscribes Graph subscriptions", async () => {
    const { f, calls } = mock([
      [/subscriptions\/sub-1$/, 200, { expirationDateTime: "2026-12-13T00:00:00Z" }],
      [/subscriptions$/, 201, { id: "sub-1", expirationDateTime: "2026-12-12T00:00:00Z" }],
    ]);
    const o = oneDrivePush(f);
    const s = await o.subscribe("t", { channelId: "ours", address: "https://x.example/hook", secret: "cs", days: 2 });
    expect(s).toMatchObject({ kind: "graph_subscription", channelId: "ours", resourceId: "sub-1" });
    expect(JSON.parse(calls[0].body!)).toMatchObject({ changeType: "updated", resource: "/me/drive/root", clientState: "cs", notificationUrl: "https://x.example/hook" });
    expect((await o.renew("t", s, 2))?.expiresAt).toBe("2026-12-13T00:00:00Z");
    expect(calls[1].method).toBe("PATCH");
    const gone = mock([[/subscriptions\//, 404, {}]]);
    expect(await oneDrivePush(gone.f).renew("t", s, 2)).toBeNull();
  });
});

describe("quota", () => {
  it("reads quota from each provider", async () => {
    const d = mock([[/get_space_usage/, 200, { used: 100, allocation: { allocated: 1000 } }]]);
    expect(await pushOps("dropbox", true, d.f).quota("t")).toEqual({ usedBytes: 100, totalBytes: 1000 });
    const g = mock([[/storageQuota/, 200, { storageQuota: { usage: "250", limit: "1000" } }]]);
    expect(await pushOps("google_drive", true, g.f).quota("t")).toEqual({ usedBytes: 250, totalBytes: 1000 });
    const gu = mock([[/storageQuota/, 200, { storageQuota: { usage: "250" } }]]);
    expect(await pushOps("google_drive", true, gu.f).quota("t")).toEqual({ usedBytes: 250, totalBytes: null });
    const o = mock([[/me\/drive/, 200, { quota: { used: 5, total: 50 } }]]);
    expect(await pushOps("onedrive", true, o.f).quota("t")).toEqual({ usedBytes: 5, totalBytes: 50 });
    expect((await pushOps("dropbox", false).quota("t")).totalBytes).toBeGreaterThan(0);
  });
});

describe("media type & capture source", () => {
  it("recognises photos and short clips and rejects the rest", () => {
    expect(mediaTypeOf("a.HEIC")).toBe("photo");
    expect(mediaTypeOf("clip.MOV")).toBe("video");
    expect(mediaTypeOf("x", "video/mp4")).toBe("video");
    expect(mediaTypeOf("notes.pdf")).toBeNull();
    expect(isWatchableMedia("a.jpg", 50_000)).toBe(true);
    expect(isWatchableMedia("a.jpg", 40 * 1024 * 1024)).toBe(false);
    expect(isWatchableMedia("clip.mp4", 200 * 1024 * 1024)).toBe(true);
    expect(isWatchableMedia("clip.mp4", 900 * 1024 * 1024)).toBe(false);
    expect(isWatchableMedia(".DS_Store.jpg", 50_000)).toBe(false);
  });

  it("guesses mobile vs DSLR from camera make or naming convention", () => {
    expect(inferCaptureSource("anything.jpg", "image/jpeg", "Apple")).toBe("mobile");
    expect(inferCaptureSource("anything.jpg", "image/jpeg", "Canon")).toBe("dslr");
    expect(inferCaptureSource("IMG_1234.HEIC", "image/heic")).toBe("mobile");
    expect(inferCaptureSource("PXL_20261210_101112.jpg")).toBe("mobile");
    expect(inferCaptureSource("DSC_0042.JPG")).toBe("dslr");
    expect(inferCaptureSource("_MG_1234.jpg")).toBe("dslr");
    expect(inferCaptureSource("case.NEF")).toBe("dslr");
    expect(inferCaptureSource("bonding before.jpg")).toBe("unknown");
    expect(inferCaptureSource("Patient implants DSC_0042.JPG")).toBe("dslr");
    expect(inferCaptureSource("after (PXL_20261210_101112).jpg")).toBe("mobile");
    expect(inferCaptureSource("WhatsApp Image 2026-12-10.jpeg")).toBe("mobile");
    expect(inferCaptureSource("IMG_1234.JPG")).toBe("unknown"); // Canon and iPhone share this pattern
  });
});
