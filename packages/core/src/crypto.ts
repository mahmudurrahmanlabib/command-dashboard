/**
 * Credential encryption at rest (PRD 12.3): AES-256-GCM, with the key taken
 * from COMMAND_ENCRYPTION_KEY and kept outside the database. The connection id
 * is bound in as additional authenticated data, so ciphertext copied onto
 * another row won't decrypt. The format is versioned so keys can be rotated.
 * There is no fallback key: a missing key is an error.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const CURRENT_VERSION = 1;

function loadKey(version: number): Buffer {
  if (version !== CURRENT_VERSION) throw new Error(`Unknown encryption key version ${version}`);
  const raw = process.env.COMMAND_ENCRYPTION_KEY;
  if (!raw) throw new Error("COMMAND_ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("COMMAND_ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  return key;
}

export function encryptSecret(plaintext: string, boundTo: string): { ciphertext: string; keyVersion: number } {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", loadKey(CURRENT_VERSION), iv);
  cipher.setAAD(Buffer.from(boundTo, "utf8"));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: [iv, tag, body].map((b) => b.toString("base64url")).join("."),
    keyVersion: CURRENT_VERSION,
  };
}

export function decryptSecret(ciphertext: string, keyVersion: number, boundTo: string): string {
  const [iv, tag, body] = ciphertext.split(".").map((p) => Buffer.from(p, "base64url"));
  if (!iv || !tag || !body) throw new Error("Malformed ciphertext");
  const decipher = createDecipheriv("aes-256-gcm", loadKey(keyVersion), iv);
  decipher.setAAD(Buffer.from(boundTo, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}
