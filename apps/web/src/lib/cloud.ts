import "server-only";
import { createHash } from "node:crypto";
import { watchOps, type ProviderKey, type RemoteFolder, type TokenSet } from "@chairside/media";
import { accessToken, PROVIDERS, source } from "@/lib/media/connections";
import { createAdminClient } from "@/lib/supabase/admin";
import { openToken, sealToken } from "@/lib/vault";

/**
 * Cloud connections (Sprint 8). One row per linked cloud account:
 *  - practice-owned (default): created when a practice owner/clinician connects their account;
 *    tokens live in media_connections for accounts connected before Sprint 8 (legacy link).
 *  - founder-owned (optional): the founder connects their own account from the Master Console.
 * Folder mappings tie one cloud folder to one practice and are the only thing the sync engine reads.
 */

export type CloudProvider = ProviderKey | "sandbox";
export type MappingPurpose = "clinical_cases" | "team_lifestyle" | "mixed";

export interface CloudConnection {
  id: string;
  owner_kind: "practice" | "founder";
  practice_id: string | null;
  provider: CloudProvider;
  account_label: string | null;
  live: boolean;
  status: "active" | "needs_reconnect" | "revoked";
  legacy_media_connection_id: string | null;
  token_ciphertext: string | null;
}

export class CloudError extends Error {}

const ctx = (id: string) => `cloud:${id}`;
const accountHash = (provider: string, label: string | undefined) => (label ? createHash("sha256").update(`${provider}:${label.toLowerCase()}`).digest("hex") : null);

export function providerLabel(p: CloudProvider): string {
  return p === "sandbox" ? "Sandbox" : (PROVIDERS.find((x) => x.key === p)?.label ?? p);
}

async function load(connectionId: string): Promise<CloudConnection> {
  const { data } = await createAdminClient()
    .from("cloud_connections")
    .select("id, owner_kind, practice_id, provider, account_label, live, status, legacy_media_connection_id, token_ciphertext")
    .eq("id", connectionId)
    .single();
  if (!data) throw new CloudError("Cloud connection not found.");
  return data as CloudConnection;
}

/** Record (or refresh) the practice-owned connection behind a media_connections row. */
export async function registerPracticeConnection(practiceId: string, userId: string, provider: ProviderKey): Promise<string | null> {
  const db = createAdminClient();
  const { data: mc } = await db.from("media_connections").select("id, live, account_label").eq("practice_id", practiceId).eq("user_id", userId).eq("provider", provider).maybeSingle();
  if (!mc) return null;
  const { data: existing } = await db.from("cloud_connections").select("id").eq("legacy_media_connection_id", mc.id).maybeSingle();
  const row = { owner_kind: "practice", practice_id: practiceId, connected_by: userId, provider, account_label: mc.account_label, live: mc.live, status: "active", last_error: null, legacy_media_connection_id: mc.id };
  if (existing) {
    await db.from("cloud_connections").update(row).eq("id", existing.id);
    return existing.id;
  }
  const { data, error } = await db.from("cloud_connections").insert(row).select("id").single();
  if (error) throw new CloudError(error.message);
  return data.id;
}

/** The sandbox connection each practice gets for demos (no credentials). */
export async function sandboxConnection(practiceId: string): Promise<string> {
  const db = createAdminClient();
  const { data } = await db.from("cloud_connections").select("id").eq("practice_id", practiceId).eq("provider", "sandbox").maybeSingle();
  if (data) return data.id;
  const { data: made, error } = await db.from("cloud_connections").insert({ owner_kind: "practice", practice_id: practiceId, provider: "sandbox", account_label: "Sandbox samples" }).select("id").single();
  if (error) throw new CloudError(error.message);
  return made.id;
}

/** Founder-owned connection from the Master Console OAuth flow. */
export async function saveFounderConnection(userId: string, provider: ProviderKey, tokens: TokenSet, live: boolean): Promise<string> {
  const db = createAdminClient();
  const hash = accountHash(provider, tokens.accountLabel);
  let id: string | null = null;
  if (hash) {
    const { data } = await db.from("cloud_connections").select("id").is("practice_id", null).eq("provider", provider).eq("account_ref_hash", hash).maybeSingle();
    id = data?.id ?? null;
  }
  if (!id) {
    const { data, error } = await db
      .from("cloud_connections")
      .insert({ owner_kind: "founder", connected_by: userId, provider, account_label: tokens.accountLabel ?? (live ? null : "Sandbox samples"), account_ref_hash: hash, live, token_ciphertext: "pending" })
      .select("id")
      .single();
    if (error) throw new CloudError(error.message);
    id = data.id as string;
  }
  const { error } = await db
    .from("cloud_connections")
    .update({ token_ciphertext: sealToken(JSON.stringify(tokens), ctx(id)), live, status: "active", last_error: null, connected_by: userId, account_label: tokens.accountLabel ?? null })
    .eq("id", id);
  if (error) throw new CloudError(error.message);
  return id;
}

/** A valid access token for any connection kind; marks the connection for reconnect when it can't get one. */
export async function connectionToken(connectionId: string): Promise<{ token: string; provider: CloudProvider; live: boolean }> {
  const c = await load(connectionId);
  if (c.status === "revoked") throw new CloudError("This cloud connection has been disconnected.");
  if (c.provider === "sandbox") return { token: "sandbox", provider: "sandbox", live: false };
  const db = createAdminClient();
  const fail = async (msg: string): Promise<never> => {
    await db.from("cloud_connections").update({ status: "needs_reconnect", last_error: msg }).eq("id", c.id);
    throw new CloudError(msg);
  };
  if (c.legacy_media_connection_id) {
    const { data: mc } = await db.from("media_connections").select("practice_id, user_id, provider").eq("id", c.legacy_media_connection_id).maybeSingle();
    if (!mc) return fail("Cloud account disconnected: the practice needs to reconnect.");
    const token = await accessToken(mc.practice_id, mc.user_id, mc.provider as ProviderKey);
    if (!token) return fail("Cloud sign-in expired: the practice needs to reconnect.");
    return { token, provider: c.provider, live: c.live };
  }
  if (!c.token_ciphertext) return fail("No credentials stored: reconnect this account.");
  const { source: src, live } = source(c.provider as ProviderKey);
  if (live !== c.live) return fail("Provider keys changed since connecting: reconnect this account.");
  const tokens = JSON.parse(openToken(c.token_ciphertext, ctx(c.id))) as TokenSet;
  if (!tokens.expiresAt || tokens.expiresAt > Date.now() || !tokens.refreshToken) return { token: tokens.accessToken, provider: c.provider, live };
  try {
    const fresh = await src.refresh(tokens.refreshToken);
    const merged = { ...tokens, ...fresh, refreshToken: fresh.refreshToken ?? tokens.refreshToken };
    await db.from("cloud_connections").update({ token_ciphertext: sealToken(JSON.stringify(merged), ctx(c.id)) }).eq("id", c.id);
    return { token: merged.accessToken, provider: c.provider, live };
  } catch {
    return fail("Cloud sign-in expired: reconnect this account.");
  }
}

function ops(provider: CloudProvider, live: boolean) {
  return watchOps(provider === "sandbox" ? "dropbox" : provider, provider === "sandbox" ? false : live);
}

/** Browse folders: top level when parentId is null, else that folder's children. */
export async function browseFolders(connectionId: string, parentId: string | null): Promise<RemoteFolder[]> {
  const { token, provider, live } = await connectionToken(connectionId);
  const o = ops(provider, live);
  return parentId ? o.listSubfolders(token, parentId) : o.listTopFolders(token);
}

export interface MapFolderInput {
  connectionId: string;
  practiceId: string;
  folderId: string;
  folderName: string;
  purpose?: MappingPurpose;
  mappedBy: string;
  auto?: boolean;
}

/** Map a folder to a practice. The cursor starts "now", so only new drops are imported. */
export async function mapFolder(i: MapFolderInput): Promise<string> {
  const { token, provider, live } = await connectionToken(i.connectionId);
  const first = await ops(provider, live).listNewFiles(token, i.folderId, null);
  const { data, error } = await createAdminClient()
    .from("folder_mappings")
    .upsert(
      {
        connection_id: i.connectionId,
        practice_id: i.practiceId,
        folder_id: i.folderId,
        folder_name: i.folderName.slice(0, 300),
        purpose: i.purpose ?? "clinical_cases",
        enabled: true,
        auto_detected: Boolean(i.auto),
        sync_cursor: first.cursor ?? new Date().toISOString(),
        last_synced_at: new Date().toISOString(),
        last_error: null,
        mapped_by: i.mappedBy,
      },
      { onConflict: "connection_id,folder_id" },
    )
    .select("id")
    .single();
  if (error) throw new CloudError(/own practice/.test(error.message) ? "That cloud account belongs to another practice." : error.message);
  return data.id;
}

export async function setMappingEnabled(mappingId: string, enabled: boolean) {
  const { error } = await createAdminClient().from("folder_mappings").update({ enabled, last_error: null }).eq("id", mappingId);
  if (error) throw new CloudError(error.message);
}

export async function removeMapping(mappingId: string) {
  await createAdminClient().from("folder_mappings").delete().eq("id", mappingId);
}

/** Disconnect: tokens are wiped and every folder it fed is paused. */
export async function revokeConnection(connectionId: string) {
  const db = createAdminClient();
  await db.from("folder_mappings").update({ enabled: false }).eq("connection_id", connectionId);
  await db.from("cloud_connections").update({ status: "revoked", token_ciphertext: null }).eq("id", connectionId);
}

export { mappingHealth, type Health } from "@/lib/cloud-health";
