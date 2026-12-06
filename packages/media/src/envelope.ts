import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Envelope encryption for the opt-in Clinical Vault.
 *
 *   Master key (MK)  - 32 bytes from VAULT_MASTER_KEY (env) or a KMS adapter. Never stored in the DB.
 *   Practice KEK     - random 32 bytes per practice, stored only WRAPPED by MK.
 *   Patient DEK      - random 32 bytes per patient record, stored only WRAPPED by the practice KEK.
 *   File             - AES-256-GCM under the patient DEK; AAD binds ciphertext to practice+patient+asset.
 *
 * Crypto-shredding: deleting a patient's wrapped DEK makes every file for that
 * patient permanently unreadable, including copies in backups. Deleting the
 * practice's wrapped KEK shreds the whole practice vault.
 *
 * This is server-side envelope encryption, not end-to-end encryption: the
 * application server can decrypt while serving an authorised request.
 */

const ALG = "aes-256-gcm";
const VERSION = 1;

export interface WrappedKey {
  /** v1 | iv(12) | tag(16) | ciphertext(32), base64 */
  wrapped: string;
  /** SHA-256 fingerprint of the wrapping key (first 8 bytes, hex) for rotation tracking. */
  wrappedBy: string;
}

export function keyFingerprint(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

export function parseMasterKey(raw: string | undefined): Buffer | null {
  if (!raw?.trim()) return null;
  // Accept keys pasted with stray formatting (quotes, backticks, Markdown link syntax).
  const hex = raw.match(/\b[0-9a-fA-F]{64}\b/);
  const v = hex ? hex[0] : raw.trim().replace(/^[`'"\[(]+|[`'"\])]+$/g, "");
  const buf = /^[0-9a-f]{64}$/i.test(v) ? Buffer.from(v, "hex") : Buffer.from(v, "base64");
  if (buf.length !== 32) throw new Error("VAULT_MASTER_KEY must be 32 bytes (64 hex chars or base64).");
  return buf;
}

/** Sandbox master key: derived, clearly labelled, never for real patient data. */
export function sandboxMasterKey(seed: string): Buffer {
  return Buffer.from(hkdfSync("sha256", Buffer.from(seed || "chairside-sandbox"), Buffer.from("chairside"), Buffer.from("vault-sandbox-mk-v1"), 32));
}

export function generateKey(): Buffer {
  return randomBytes(32);
}

function seal(key: Buffer, plaintext: Buffer, aad: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv(ALG, key, iv);
  c.setAAD(aad);
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), ct]);
}

function open(key: Buffer, sealed: Buffer, aad: Buffer): Buffer {
  if (sealed[0] !== VERSION) throw new Error("Unknown vault format version");
  const iv = sealed.subarray(1, 13);
  const tag = sealed.subarray(13, 29);
  const ct = sealed.subarray(29);
  const d = createDecipheriv(ALG, key, iv);
  d.setAAD(aad);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}

export function wrapKey(wrappingKey: Buffer, key: Buffer, context: string): WrappedKey {
  return { wrapped: seal(wrappingKey, key, Buffer.from(`wrap:${context}`)).toString("base64"), wrappedBy: keyFingerprint(wrappingKey) };
}

export function unwrapKey(wrappingKey: Buffer, w: WrappedKey | string, context: string): Buffer {
  const wrapped = typeof w === "string" ? w : w.wrapped;
  const key = open(wrappingKey, Buffer.from(wrapped, "base64"), Buffer.from(`wrap:${context}`));
  if (key.length !== 32) throw new Error("Unwrapped key has wrong length");
  return key;
}

export function encryptFile(dek: Buffer, plaintext: Uint8Array, aad: string): Buffer {
  return seal(dek, Buffer.from(plaintext), Buffer.from(`file:${aad}`));
}

export function decryptFile(dek: Buffer, ciphertext: Uint8Array, aad: string): Buffer {
  return open(dek, Buffer.from(ciphertext), Buffer.from(`file:${aad}`));
}

/** Contexts used for AAD so a wrapped key or file can't be swapped between records. */
export const ctx = {
  practiceKek: (practiceId: string) => `practice:${practiceId}`,
  patientDek: (practiceId: string, patientKeyId: string) => `practice:${practiceId}:patient:${patientKeyId}`,
  file: (practiceId: string, patientKeyId: string, assetId: string) => `${practiceId}:${patientKeyId}:${assetId}`,
};

/** Pseudonymous, practice-scoped patient reference: HMAC of the practice's own patient ID under the KEK. */
export function patientRefHash(kek: Buffer, practicePatientId: string): string {
  const normalized = practicePatientId.trim().toUpperCase().replace(/\s+/g, "");
  return createHash("sha256").update(Buffer.concat([kek, Buffer.from(`|patient|${normalized}`)])).digest("hex");
}

export function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
