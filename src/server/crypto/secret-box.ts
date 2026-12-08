import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { kmsFromEnv, type Kms } from "./kms";

/**
 * feat/bvnk: a value encrypted under the KMS master key (CLEARLINE_KMS_KEYS, or a hosted KMS), without needing the
 * organisation's data keys, so a delivery with no signed-in user (a provider webhook) can open its connection's secret.
 * Envelope: a fresh 32-byte key per value seals it with AES-256-GCM; only that key is wrapped by the KMS. The context
 * (organisation + connection + purpose) is bound both into the wrap and as the AES additional data, so a value copied
 * to another connection, organisation or purpose does not open. Stored as `<wrapped key>.<base64url(iv|ct|tag)>`.
 * Errors never carry the value, the key or the ciphertext.
 */
export class SecretBoxError extends Error { readonly code = "SECRET_BOX"; }

export const credentialsContext = (orgId: string, connectionId: string) => `provider-credentials|org:${orgId}|conn:${connectionId}`;
export const webhookKeyContext = (orgId: string, connectionId: string) => `provider-webhook-key|org:${orgId}|conn:${connectionId}`;
export const webhookPayloadContext = (orgId: string, connectionId: string, eventId: string) => `provider-webhook|org:${orgId}|conn:${connectionId}|event:${eventId}`;

export async function sealSecret(plaintext: string, context: string, kms: Kms | null = kmsFromEnv()): Promise<{ kekId: string; sealed: string }> {
  if (!kms) throw new SecretBoxError("No KMS is configured (CLEARLINE_KMS_KEYS); a provider secret is never stored unencrypted.");
  const dek = randomBytes(32);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", dek, iv);
  c.setAAD(Buffer.from(`clearline/secret-box/v1|${context}`));
  const body = Buffer.concat([iv, c.update(plaintext, "utf8"), c.final(), c.getAuthTag()]);
  const w = await kms.wrap(dek, `secret-box|${context}`);
  dek.fill(0);
  return { kekId: w.kekId, sealed: `${w.wrapped}.${body.toString("base64url")}` };
}

export async function openSecret(kekId: string, sealed: string, context: string, kms: Kms | null = kmsFromEnv()): Promise<string> {
  if (!kms) throw new SecretBoxError("No KMS is configured (CLEARLINE_KMS_KEYS).");
  const m = /^((?:lk1|hk1)\.[A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(sealed);
  if (!m) throw new SecretBoxError("A stored provider secret is not in the sealed format.");
  const dek = await kms.unwrap({ kekId, wrapped: m[1] }, `secret-box|${context}`);
  const body = Buffer.from(m[2], "base64url");
  if (body.length < 12 + 16) throw new SecretBoxError("A stored provider secret is truncated.");
  try {
    const d = createDecipheriv("aes-256-gcm", dek, body.subarray(0, 12));
    d.setAAD(Buffer.from(`clearline/secret-box/v1|${context}`));
    d.setAuthTag(body.subarray(body.length - 16));
    return Buffer.concat([d.update(body.subarray(12, body.length - 16)), d.final()]).toString("utf8");
  } catch {
    throw new SecretBoxError("A stored provider secret did not open (altered, moved, or the wrong key).");
  } finally { dek.fill(0); }
}
