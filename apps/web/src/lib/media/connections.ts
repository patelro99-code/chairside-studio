import "server-only";
import { resolveSource, type PhotoSource, type ProviderKey, type TokenSet } from "@chairside/media";
import { createAdminClient } from "@/lib/supabase/admin";
import { openToken, sealToken } from "@/lib/vault";

export const PROVIDERS: Array<{ key: ProviderKey; label: string }> = [
  { key: "dropbox", label: "Dropbox" },
  { key: "google_drive", label: "Google Drive" },
  { key: "onedrive", label: "OneDrive" },
];

export function isProvider(p: string): p is ProviderKey {
  return PROVIDERS.some((x) => x.key === p);
}

export function source(p: ProviderKey): { source: PhotoSource; live: boolean } {
  return resolveSource(p, process.env);
}

const tokenCtx = (practiceId: string, userId: string, p: ProviderKey) => `${practiceId}:${userId}:${p}`;

export async function saveConnection(practiceId: string, userId: string, p: ProviderKey, tokens: TokenSet, live: boolean) {
  const { error } = await createAdminClient()
    .from("media_connections")
    .upsert(
      {
        practice_id: practiceId,
        user_id: userId,
        provider: p,
        live,
        account_label: tokens.accountLabel ?? (live ? null : "Sandbox samples"),
        token_ciphertext: sealToken(JSON.stringify(tokens), tokenCtx(practiceId, userId, p)),
      },
      { onConflict: "practice_id,user_id,provider" },
    );
  if (error) throw new Error(error.message);
}

/** A valid access token for this user's connection, refreshing (and re-sealing) when expired. */
export async function accessToken(practiceId: string, userId: string, p: ProviderKey): Promise<string | null> {
  const db = createAdminClient();
  const { data } = await db
    .from("media_connections")
    .select("token_ciphertext, live")
    .eq("practice_id", practiceId)
    .eq("user_id", userId)
    .eq("provider", p)
    .maybeSingle();
  if (!data?.token_ciphertext) return null;
  const { source: src, live } = source(p);
  if (data.live !== live) return null; // credentials added/removed since connecting: reconnect
  const tokens = JSON.parse(openToken(data.token_ciphertext, tokenCtx(practiceId, userId, p))) as TokenSet;
  if (!tokens.expiresAt || tokens.expiresAt > Date.now() || !tokens.refreshToken) return tokens.accessToken;
  const fresh = await src.refresh(tokens.refreshToken);
  await saveConnection(practiceId, userId, p, { ...tokens, ...fresh, refreshToken: fresh.refreshToken ?? tokens.refreshToken }, live);
  return fresh.accessToken;
}
