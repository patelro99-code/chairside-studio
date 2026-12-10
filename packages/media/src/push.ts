import { createHmac, timingSafeEqual } from "node:crypto";
import { ConnectorError, type ProviderKey } from "./connectors";

/**
 * Instant change notifications ("push") for cloud storage, plus storage quota.
 *
 *  Dropbox     app-level webhook (set once in the Dropbox App Console). GET ?challenge=… must be echoed;
 *              POST bodies are signed: X-Dropbox-Signature = hex HMAC-SHA256(app secret, raw body).
 *              The body lists Dropbox account ids that changed; we route by sha256 of the account id.
 *  Google      per-account changes.watch channel (expires; we renew). Each notification carries our
 *              channel id and a channel token we derived from a server secret, so it can be verified.
 *  OneDrive    Microsoft Graph subscription on the drive root (expires; we renew). Validation is a
 *              POST ?validationToken=… to echo; notifications carry our clientState secret.
 */

type Fetch = typeof fetch;

async function j<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw new ConnectorError(`${what} failed (${res.status})`, res.status);
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Verification (pure)
// ---------------------------------------------------------------------------

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function verifyDropboxSignature(appSecret: string, rawBody: string, signature: string | null): boolean {
  if (!appSecret || !signature || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  return safeEqual(expected, signature.toLowerCase());
}

/** Dropbox only ever sends account ids; anything else in the body is ignored. */
export function dropboxChangedAccounts(body: unknown): string[] {
  const accounts = (body as { list_folder?: { accounts?: unknown } } | null)?.list_folder?.accounts;
  return Array.isArray(accounts) ? accounts.filter((a): a is string => typeof a === "string" && /^dbid:[\w-]{10,80}$/.test(a)).slice(0, 500) : [];
}

/** Per-channel / per-subscription secret, derived so nothing extra has to be stored or configured. */
export function channelSecret(serverSecret: string, channelId: string): string {
  if (!serverSecret) throw new ConnectorError("No webhook secret configured");
  return createHmac("sha256", serverSecret).update(`cloud-push:${channelId}`).digest("base64url");
}

export function verifyChannelSecret(serverSecret: string, channelId: string, presented: string | null): boolean {
  if (!serverSecret || !presented || !channelId) return false;
  return safeEqual(channelSecret(serverSecret, channelId), presented);
}

export interface GoogleNotification {
  channelId: string;
  token: string | null;
  resourceState: string;
  resourceId: string | null;
  messageNumber: number | null;
}

/** Google sends everything in headers; the body is empty. */
export function parseGoogleHeaders(h: { get(name: string): string | null }): GoogleNotification | null {
  const channelId = h.get("x-goog-channel-id");
  const state = h.get("x-goog-resource-state");
  if (!channelId || !state || !/^[\w-]{8,64}$/.test(channelId)) return null;
  const n = Number(h.get("x-goog-message-number"));
  return { channelId, token: h.get("x-goog-channel-token"), resourceState: state, resourceId: h.get("x-goog-resource-id"), messageNumber: Number.isFinite(n) ? n : null };
}

/** "sync" is the handshake sent when a channel opens; it means nothing changed. */
export const GOOGLE_CHANGE_STATES = new Set(["change", "update", "add", "remove", "trash", "untrash"]);

export interface GraphNotification {
  subscriptionId: string;
  clientState: string | null;
}

export function parseGraphNotifications(body: unknown): GraphNotification[] {
  const value = (body as { value?: unknown } | null)?.value;
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 100)
    .filter((v): v is { subscriptionId: string; clientState?: string } => typeof v?.subscriptionId === "string" && /^[\w-]{8,64}$/.test(v.subscriptionId))
    .map((v) => ({ subscriptionId: v.subscriptionId, clientState: typeof v.clientState === "string" ? v.clientState : null }));
}

// ---------------------------------------------------------------------------
// Channel lifetimes
// ---------------------------------------------------------------------------

export const GOOGLE_CHANNEL_DAYS = 6; // Drive caps changes channels at ~7 days
export const GRAPH_SUBSCRIPTION_DAYS = 2; // well inside Graph's driveItem limit, renewed daily
const RENEW_WITHIN_MS = 36 * 3600_000;

export interface PushState {
  kind?: "dropbox_app" | "google_channel" | "graph_subscription";
  channelId?: string;
  resourceId?: string | null;
  expiresAt?: string;
  lastNotificationAt?: string;
  error?: string | null;
}

/** Whether a channel/subscription is missing or close enough to expiry to renew now. */
export function needsRenewal(provider: ProviderKey, state: PushState | null | undefined, now = Date.now()): boolean {
  if (provider === "dropbox") return false; // app-level webhook, never expires
  if (!state?.channelId || !state.expiresAt) return true;
  return Date.parse(state.expiresAt) - now < RENEW_WITHIN_MS;
}

// ---------------------------------------------------------------------------
// Provider calls
// ---------------------------------------------------------------------------

export interface Quota {
  usedBytes: number | null;
  totalBytes: number | null;
}

export interface PushOps {
  /** Stable account id (Dropbox routes notifications by it). */
  accountId(token: string): Promise<string | null>;
  quota(token: string): Promise<Quota>;
  /** Open (or re-open) a notification channel. Dropbox: no-op. */
  subscribe(token: string, p: { channelId: string; address: string; secret: string; days: number }): Promise<PushState>;
  /** Extend an existing channel where the provider allows it (Graph); otherwise null → resubscribe. */
  renew(token: string, state: PushState, days: number): Promise<PushState | null>;
  unsubscribe(token: string, state: PushState): Promise<void>;
}

const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

export function dropboxPush(f: Fetch = fetch): PushOps {
  const H = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });
  return {
    async accountId(t) {
      const b = await j<{ account_id?: string }>(await f("https://api.dropboxapi.com/2/users/get_current_account", { method: "POST", headers: H(t), body: "null" }), "Dropbox account");
      return b.account_id ?? null;
    },
    async quota(t) {
      const b = await j<{ used?: number; allocation?: { allocated?: number } }>(await f("https://api.dropboxapi.com/2/users/get_space_usage", { method: "POST", headers: H(t), body: "null" }), "Dropbox space usage");
      return { usedBytes: b.used ?? null, totalBytes: b.allocation?.allocated ?? null };
    },
    async subscribe() {
      return { kind: "dropbox_app" };
    },
    async renew(_t, state) {
      return state;
    },
    async unsubscribe() {},
  };
}

export function googleDrivePush(f: Fetch = fetch): PushOps {
  const H = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });
  return {
    async accountId(t) {
      const b = await j<{ user?: { permissionId?: string } }>(await f("https://www.googleapis.com/drive/v3/about?fields=user(permissionId)", { headers: H(t) }), "Google account");
      return b.user?.permissionId ?? null;
    },
    async quota(t) {
      const b = await j<{ storageQuota?: { limit?: string; usage?: string } }>(await f("https://www.googleapis.com/drive/v3/about?fields=storageQuota(limit,usage)", { headers: H(t) }), "Google storage quota");
      const n = (v?: string) => (v ? Number(v) : null);
      return { usedBytes: n(b.storageQuota?.usage), totalBytes: n(b.storageQuota?.limit) };
    },
    async subscribe(t, p) {
      const start = await j<{ startPageToken: string }>(await f("https://www.googleapis.com/drive/v3/changes/startPageToken", { headers: H(t) }), "Google start token");
      const expiration = Date.now() + p.days * 86_400_000;
      const b = await j<{ id: string; resourceId: string; expiration?: string }>(
        await f(`https://www.googleapis.com/drive/v3/changes/watch?pageToken=${encodeURIComponent(start.startPageToken)}`, {
          method: "POST",
          headers: H(t),
          body: JSON.stringify({ id: p.channelId, type: "web_hook", address: p.address, token: p.secret, expiration: String(expiration) }),
        }),
        "Google changes.watch",
      );
      return { kind: "google_channel", channelId: b.id, resourceId: b.resourceId, expiresAt: new Date(b.expiration ? Number(b.expiration) : expiration).toISOString(), error: null };
    },
    async renew() {
      return null; // Drive channels can't be extended: open a new one, close the old.
    },
    async unsubscribe(t, s) {
      if (!s.channelId || !s.resourceId) return;
      const res = await f("https://www.googleapis.com/drive/v3/channels/stop", { method: "POST", headers: H(t), body: JSON.stringify({ id: s.channelId, resourceId: s.resourceId }) });
      if (!res.ok && res.status !== 404) throw new ConnectorError(`Google channels.stop failed (${res.status})`, res.status);
    },
  };
}

export function oneDrivePush(f: Fetch = fetch): PushOps {
  const H = (t: string) => ({ authorization: `Bearer ${t}`, "content-type": "application/json" });
  return {
    async accountId(t) {
      const b = await j<{ id?: string }>(await f("https://graph.microsoft.com/v1.0/me/drive?$select=id", { headers: H(t) }), "OneDrive account");
      return b.id ?? null;
    },
    async quota(t) {
      const b = await j<{ quota?: { used?: number; total?: number } }>(await f("https://graph.microsoft.com/v1.0/me/drive?$select=quota", { headers: H(t) }), "OneDrive quota");
      return { usedBytes: b.quota?.used ?? null, totalBytes: b.quota?.total ?? null };
    },
    async subscribe(t, p) {
      const b = await j<{ id: string; expirationDateTime: string }>(
        await f("https://graph.microsoft.com/v1.0/subscriptions", {
          method: "POST",
          headers: H(t),
          body: JSON.stringify({ changeType: "updated", notificationUrl: p.address, resource: "/me/drive/root", expirationDateTime: iso(p.days), clientState: p.secret }),
        }),
        "Graph subscription",
      );
      // Graph assigns its own id; our channelId stays the key the clientState was derived from.
      return { kind: "graph_subscription", channelId: p.channelId, resourceId: b.id, expiresAt: b.expirationDateTime, error: null };
    },
    async renew(t, s, days) {
      if (!s.resourceId) return null;
      const res = await f(`https://graph.microsoft.com/v1.0/subscriptions/${encodeURIComponent(s.resourceId)}`, { method: "PATCH", headers: H(t), body: JSON.stringify({ expirationDateTime: iso(days) }) });
      if (res.status === 404) return null;
      const b = await j<{ expirationDateTime: string }>(res, "Graph subscription renewal");
      return { ...s, expiresAt: b.expirationDateTime, error: null };
    },
    async unsubscribe(t, s) {
      if (!s.resourceId) return;
      const res = await f(`https://graph.microsoft.com/v1.0/subscriptions/${encodeURIComponent(s.resourceId)}`, { method: "DELETE", headers: H(t) });
      if (!res.ok && res.status !== 404) throw new ConnectorError(`Graph unsubscribe failed (${res.status})`, res.status);
    },
  };
}

/** Sandbox: generous fake quota, push "works" without calling anyone. */
export function sandboxPush(): PushOps {
  return {
    accountId: async () => "sandbox",
    quota: async () => ({ usedBytes: 3.2e9, totalBytes: 15e9 }),
    subscribe: async (_t, p) => ({ kind: "google_channel", channelId: p.channelId, resourceId: "sandbox", expiresAt: iso(p.days), error: null }),
    renew: async (_t, s, days) => ({ ...s, expiresAt: iso(days) }),
    unsubscribe: async () => {},
  };
}

export function pushOps(provider: ProviderKey, live: boolean, f: Fetch = fetch): PushOps {
  if (!live) return sandboxPush();
  return { dropbox: dropboxPush, google_drive: googleDrivePush, onedrive: oneDrivePush }[provider](f);
}

// ---------------------------------------------------------------------------
// Capture source (read before metadata is stripped; never stored as raw EXIF)
// ---------------------------------------------------------------------------

export type CaptureSource = "mobile" | "dslr" | "unknown";

// Camera naming conventions, matched anywhere in the name (people often prefix patient/treatment words).
const DSLR_NAME = /(?:^|[\s(_-])(?:DSC[_F]?\d{3,}|_?MG_\d{3,}|_DSC\d{3,}|DSCN\d{3,}|DSCF\d{3,}|P\d{7}\.)/i;
const RAW_EXT = /\.(cr2|cr3|nef|arw|raf|orf|rw2|dng)$/i;
const MOBILE_NAME = /(?:^|[\s(_-])(?:PXL_\d{8}|IMG_\d{8}_\d{6}|VID_\d{8}|\d{8}_\d{6}|IMG_\d{4}\.(?:HEIC|HEIF|MOV)$)|^(?:signal-|WhatsApp )/i;

/**
 * Best guess at what took the photo, from the camera make (when the caller read it before scrubbing)
 * or the file name convention. Used only to choose enhancement presets; never shown as fact.
 */
export function inferCaptureSource(name: string, mime?: string | null, cameraMake?: string | null): CaptureSource {
  const make = cameraMake?.toLowerCase().trim();
  if (make) {
    if (/apple|samsung|google|huawei|xiaomi|oneplus|oppo|motorola|sony mobile|nothing/.test(make)) return "mobile";
    if (/canon|nikon|fujifilm|olympus|om digital|panasonic|leica|pentax|ricoh|hasselblad|sony/.test(make)) return "dslr";
  }
  if (mime === "image/heic" || mime === "image/heif") return "mobile";
  if (RAW_EXT.test(name) || DSLR_NAME.test(name)) return "dslr";
  if (MOBILE_NAME.test(name)) return "mobile";
  return "unknown";
}
