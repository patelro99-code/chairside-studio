import "server-only";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { channelSecret, GOOGLE_CHANNEL_DAYS, GRAPH_SUBSCRIPTION_DAYS, needsRenewal, pushOps, type ProviderKey, type PushState } from "@chairside/media";
import { appUrl } from "@/lib/app-url";
import { connectionToken } from "@/lib/cloud";
import { recordHeartbeat } from "@/lib/ops";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Instant change notifications for cloud connections. Polling every 5 minutes stays on as the
 * fallback; push only makes it faster. Every failure here degrades to "polling only", never to
 * a broken sync.
 */

export const WEBHOOK_SLUG: Record<ProviderKey, string> = { dropbox: "dropbox", google_drive: "google", onedrive: "onedrive" };

/** Secret used to derive Google channel tokens / Graph clientState. Explicit env, else derived from the vault key. */
export function webhookServerSecret(): string | null {
  const explicit = process.env.CLOUD_WEBHOOK_SECRET?.trim();
  if (explicit) return explicit;
  const vault = process.env.VAULT_MASTER_KEY?.trim();
  return vault ? createHmac("sha256", vault).update("chairside:cloud-webhook:v1").digest("base64url") : null;
}

export const pushKeyHash = (provider: string, accountId: string) => createHash("sha256").update(`${provider}:${accountId}`).digest("hex");

interface Row {
  id: string;
  provider: string;
  live: boolean;
  status: string;
  webhook: PushState | null;
  push_status: string;
}

async function load(id: string): Promise<Row | null> {
  const { data } = await createAdminClient().from("cloud_connections").select("id, provider, live, status, webhook, push_status").eq("id", id).maybeSingle();
  return (data as Row | null) ?? null;
}

/** Turn on (or renew) push for one connection, and refresh its quota while we hold a token. */
export async function ensurePush(connectionId: string, opts: { force?: boolean } = {}): Promise<{ status: string; error?: string }> {
  const db = createAdminClient();
  const c = await load(connectionId);
  if (!c || c.status !== "active") return { status: "off" };
  if (c.provider === "sandbox" || !c.live) {
    await db.from("cloud_connections").update({ push_status: "polling_only" }).eq("id", c.id);
    return { status: "polling_only" };
  }
  const provider = c.provider as ProviderKey;
  const secret = webhookServerSecret();
  try {
    const { token } = await connectionToken(c.id);
    const ops = pushOps(provider, true);
    await refreshQuotaWith(c.id, () => ops.quota(token));
    const update: Record<string, unknown> = {};
    const account = await ops.accountId(token);
    if (account) update.push_key_hash = pushKeyHash(provider, account);

    let state: PushState | null = c.webhook && Object.keys(c.webhook).length ? c.webhook : null;
    if (provider === "dropbox") {
      // App-level webhook: works once the URL is set in the Dropbox App Console and DROPBOX_CLIENT_SECRET signs bodies.
      state = { kind: "dropbox_app", error: null };
      update.push_status = process.env.DROPBOX_CLIENT_SECRET ? "live" : "polling_only";
      update.push_expires_at = null;
    } else if (!secret) {
      update.push_status = "polling_only";
    } else if (opts.force || needsRenewal(provider, state)) {
      const days = provider === "google_drive" ? GOOGLE_CHANNEL_DAYS : GRAPH_SUBSCRIPTION_DAYS;
      const renewed = state ? await ops.renew(token, state, days).catch(() => null) : null;
      if (renewed) {
        state = renewed;
      } else {
        if (state) await ops.unsubscribe(token, state).catch(() => undefined);
        const channelId = randomUUID();
        state = await ops.subscribe(token, { channelId, address: `${appUrl()}/api/webhooks/cloud/${WEBHOOK_SLUG[provider]}`, secret: channelSecret(secret, channelId), days });
      }
      update.push_status = "live";
      update.push_expires_at = state.expiresAt ?? null;
    }
    if (state) update.webhook = { ...state, lastNotificationAt: c.webhook?.lastNotificationAt, error: null };
    await db.from("cloud_connections").update(update).eq("id", c.id);
    return { status: String(update.push_status ?? c.push_status) };
  } catch (err) {
    const msg = (err as Error).message.slice(0, 300);
    await db
      .from("cloud_connections")
      .update({ push_status: "error", webhook: { ...(c.webhook ?? {}), error: msg } })
      .eq("id", c.id);
    return { status: "error", error: msg };
  }
}

/** Stop push when a connection is disconnected (best effort). */
export async function stopPush(connectionId: string): Promise<void> {
  const c = await load(connectionId);
  if (!c?.live || !c.webhook || c.provider === "sandbox") return;
  try {
    const { token } = await connectionToken(c.id);
    await pushOps(c.provider as ProviderKey, true).unsubscribe(token, c.webhook);
  } catch {
    /* token may already be revoked */
  }
}

async function refreshQuotaWith(connectionId: string, read: () => Promise<{ usedBytes: number | null; totalBytes: number | null }>) {
  const q = await read();
  await createAdminClient()
    .from("cloud_connections")
    .update({ quota_used_bytes: q.usedBytes, quota_total_bytes: q.totalBytes, quota_checked_at: new Date().toISOString() })
    .eq("id", connectionId);
  return q;
}

export async function refreshQuota(connectionId: string) {
  const c = await load(connectionId);
  if (!c || c.status !== "active") return null;
  const { token, provider, live } = await connectionToken(c.id);
  return refreshQuotaWith(c.id, () => pushOps(provider === "sandbox" ? "dropbox" : provider, live).quota(token));
}

/** Hourly: renew channels that are due (or broken), refresh quota everywhere. */
export async function renewDueChannels(): Promise<{ renewed: number; quota: number }> {
  const db = createAdminClient();
  const { data } = await db.from("cloud_connections").select("id, provider, live, webhook, push_status, folder_mappings!inner(id)").eq("status", "active").eq("folder_mappings.enabled", true);
  let renewed = 0;
  let quota = 0;
  const seen = new Set<string>();
  for (const c of (data ?? []) as unknown as Row[]) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    const due = c.provider !== "sandbox" && c.live && (c.push_status !== "live" || needsRenewal(c.provider as ProviderKey, c.webhook));
    if (due) {
      await ensurePush(c.id);
      renewed++;
    } else {
      await refreshQuota(c.id).catch(() => null);
    }
    quota++;
  }
  return { renewed, quota };
}

/** Route a verified notification to its connection: stamp it and its folders. */
export async function recordNotification(connectionIds: string[]): Promise<void> {
  if (!connectionIds.length) return;
  const db = createAdminClient();
  const now = new Date().toISOString();
  await db.from("cloud_connections").update({ last_notification_at: now }).in("id", connectionIds);
  await db.from("folder_mappings").update({ last_event_at: now }).in("connection_id", connectionIds).eq("enabled", true);
  await recordHeartbeat("cloud_webhook", true, { connections: connectionIds.length });
}

export async function connectionsForDropboxAccounts(accountIds: string[]): Promise<string[]> {
  if (!accountIds.length) return [];
  const { data } = await createAdminClient()
    .from("cloud_connections")
    .select("id")
    .eq("provider", "dropbox")
    .eq("status", "active")
    .in(
      "push_key_hash",
      accountIds.map((a) => pushKeyHash("dropbox", a)),
    );
  return (data ?? []).map((r) => r.id as string);
}

export async function connectionForChannel(channelId: string): Promise<{ id: string; provider: string } | null> {
  const { data } = await createAdminClient().from("cloud_connections").select("id, provider").eq("status", "active").eq("webhook->>channelId", channelId).maybeSingle();
  return data ?? null;
}

export async function connectionForGraphSubscription(subscriptionId: string): Promise<{ id: string; channelId: string } | null> {
  const { data } = await createAdminClient().from("cloud_connections").select("id, webhook").eq("provider", "onedrive").eq("status", "active").eq("webhook->>resourceId", subscriptionId).maybeSingle();
  const channelId = (data?.webhook as PushState | null)?.channelId;
  return data && channelId ? { id: data.id, channelId } : null;
}
