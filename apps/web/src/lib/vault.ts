import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import {
  ctx,
  decryptFile,
  encryptFile,
  generateKey,
  keyFingerprint,
  parseMasterKey,
  patientRefHash,
  sandboxMasterKey,
  unwrapKey,
  wrapKey,
} from "@chairside/media";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Master key resolution. Live: VAULT_MASTER_KEY (32 bytes, hex or base64) set
 * in Vercel. Sandbox: a key derived from the deployment's service secret,
 * flagged `mk_source='sandbox'` on every practice so it can be re-wrapped
 * later, and shown in the UI as "not for real patient data".
 */
export function masterKey(): { key: Buffer; source: "env" | "sandbox" } {
  const live = parseMasterKey(process.env.VAULT_MASTER_KEY);
  if (live) return { key: live, source: "env" };
  return { key: sandboxMasterKey(process.env.SUPABASE_SECRET_KEY ?? "chairside-local"), source: "sandbox" };
}

export function vaultLive(): boolean {
  return Boolean(process.env.VAULT_MASTER_KEY?.trim());
}

export class VaultError extends Error {}

export async function enableVault(practiceId: string, userId: string) {
  const db = createAdminClient();
  const { data: existing } = await db.from("practice_vault").select("wrapped_kek, enabled").eq("practice_id", practiceId).maybeSingle();
  if (existing?.enabled) return;
  const mk = masterKey();
  const wrapped = existing?.wrapped_kek ?? wrapKey(mk.key, generateKey(), ctx.practiceKek(practiceId)).wrapped;
  const { error } = await db.from("practice_vault").upsert({
    practice_id: practiceId,
    enabled: true,
    wrapped_kek: wrapped,
    mk_fingerprint: keyFingerprint(mk.key),
    mk_source: mk.source,
    enabled_by: userId,
    enabled_at: new Date().toISOString(),
    disabled_at: null,
  });
  if (error) throw new VaultError(error.message);
}

async function practiceKek(practiceId: string): Promise<Buffer> {
  const { data } = await createAdminClient().from("practice_vault").select("enabled, wrapped_kek").eq("practice_id", practiceId).maybeSingle();
  if (!data?.enabled || !data.wrapped_kek) throw new VaultError("The Clinical Vault isn't enabled for this practice.");
  try {
    return unwrapKey(masterKey().key, data.wrapped_kek, ctx.practiceKek(practiceId));
  } catch {
    throw new VaultError("Vault key could not be unlocked. Check VAULT_MASTER_KEY hasn't changed.");
  }
}

/** Create (or find) a vault patient from the practice's own record number. Only a keyed hash is stored. */
export async function upsertVaultPatient(practiceId: string, userId: string, practicePatientId: string, label: string, consentNote: string | null) {
  const kek = await practiceKek(practiceId);
  const refHash = patientRefHash(kek, practicePatientId);
  const db = createAdminClient();
  const { data: found } = await db.from("vault_patients").select("id").eq("practice_id", practiceId).eq("ref_hash", refHash).is("shredded_at", null).maybeSingle();
  if (found) return found.id as string;
  const id = crypto.randomUUID();
  const wrapped = wrapKey(kek, generateKey(), ctx.patientDek(practiceId, id));
  const { error } = await db.from("vault_patients").insert({
    id,
    practice_id: practiceId,
    ref_hash: refHash,
    label,
    wrapped_dek: wrapped.wrapped,
    kek_fingerprint: wrapped.wrappedBy,
    consent_recorded_at: consentNote ? new Date().toISOString() : null,
    consent_recorded_by: consentNote ? userId : null,
    consent_note: consentNote,
    created_by: userId,
  });
  if (error) throw new VaultError(error.message);
  return id;
}

async function patientDek(practiceId: string, patientId: string): Promise<Buffer> {
  const { data } = await createAdminClient().from("vault_patients").select("wrapped_dek, practice_id").eq("id", patientId).maybeSingle();
  if (!data || data.practice_id !== practiceId) throw new VaultError("Vault patient not found.");
  if (!data.wrapped_dek) throw new VaultError("This record has been shredded and can't be decrypted.");
  return unwrapKey(await practiceKek(practiceId), data.wrapped_dek, ctx.patientDek(practiceId, patientId));
}

export async function sealForPatient(practiceId: string, patientId: string, assetId: string, bytes: Uint8Array): Promise<Buffer> {
  return encryptFile(await patientDek(practiceId, patientId), bytes, ctx.file(practiceId, patientId, assetId));
}

export async function openForPatient(practiceId: string, patientId: string, assetId: string, bytes: Uint8Array): Promise<Buffer> {
  return decryptFile(await patientDek(practiceId, patientId), bytes, ctx.file(practiceId, patientId, assetId));
}

// ---------------------------------------------------------------------------
// App-level secret box for OAuth refresh tokens (key derived from the master key).
// ---------------------------------------------------------------------------

function tokenKey(): Buffer {
  return Buffer.from(hkdfSync("sha256", masterKey().key, Buffer.from("chairside"), Buffer.from("connector-tokens-v1"), 32));
}

export function sealToken(plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", tokenKey(), iv);
  c.setAAD(Buffer.from(context));
  const ct = Buffer.concat([c.update(plaintext, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}

export function openToken(sealed: string, context: string): string {
  const b = Buffer.from(sealed, "base64");
  const d = createDecipheriv("aes-256-gcm", tokenKey(), b.subarray(0, 12));
  d.setAAD(Buffer.from(context));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}
