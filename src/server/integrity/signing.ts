import "server-only";
import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { SIGNATURE_ALG, type SignatureVerifier, type TrustedKey } from "@/lib/clearline/integrity/algorithms";
import { base64 } from "@/lib/clearline/integrity/bytes";
import { UNSIGNED_REASON, type Signature } from "@/lib/clearline/integrity/statements";

/**
 * The Clearline signing key for packs, daily roots and approval statements (ledger-grade part 4).
 *
 *   CLEARLINE_PACK_SIGNING_KEY   an Ed25519 private key, PKCS#8: either PEM (the PKCS#8 "PRIVATE KEY" block; newlines
 *                                may be written as \n) or the base64 of the PKCS#8 DER. Never logged, never returned.
 *   CLEARLINE_PACK_PUBLIC_KEYS   optional: earlier public keys still trusted for verification after a rotation,
 *                                comma-separated base64 SPKI DER (each key's id is derived, never configured).
 *
 * Key id = "ed25519:" + the first 32 hex of SHA-256(SPKI DER of the public key): a fingerprint anyone can recompute
 * from the published key. With no key configured every document says UNSIGNED (never pretended).
 * Generate one (operator, once): openssl genpkey -algorithm ed25519 -out clearline-pack.pem
 */

export interface SigningKey { keyId: string; alg: typeof SIGNATURE_ALG; privateKey: KeyObject; publicKey: KeyObject; publicKeyDer: Uint8Array; publicKeyPem: string }

export const keyIdOf = (spkiDer: Uint8Array) => `ed25519:${createHash("sha256").update(spkiDer).digest("hex").slice(0, 32)}`;

export function parseSigningKey(raw: string): SigningKey {
  const v = raw.trim().replace(/\\n/g, "\n");
  let privateKey: KeyObject;
  try {
    privateKey = v.includes("BEGIN") ? createPrivateKey({ key: v, format: "pem" }) : createPrivateKey({ key: Buffer.from(v, "base64"), format: "der", type: "pkcs8" });
  } catch { throw new Error("CLEARLINE_PACK_SIGNING_KEY is not a PKCS#8 private key (PEM or base64 DER)"); }
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("CLEARLINE_PACK_SIGNING_KEY must be an Ed25519 key");
  const publicKey = createPublicKey(privateKey);
  const der = new Uint8Array(publicKey.export({ format: "der", type: "spki" }));
  return { keyId: keyIdOf(der), alg: SIGNATURE_ALG, privateKey, publicKey, publicKeyDer: der, publicKeyPem: String(publicKey.export({ format: "pem", type: "spki" })) };
}

let cached: { raw: string; key: SigningKey } | null = null;
/** The configured key, or null (documents are then UNSIGNED). Read from the environment on every call (tests set it). */
export function signingKey(env: NodeJS.ProcessEnv = process.env): SigningKey | null {
  const raw = env.CLEARLINE_PACK_SIGNING_KEY;
  if (!raw || !raw.trim()) return null;
  if (cached?.raw !== raw) cached = { raw, key: parseSigningKey(raw) };
  return cached.key;
}

export function signBytes(message: Uint8Array, key: SigningKey | null = signingKey()): Signature {
  if (!key) return { status: "UNSIGNED", reason: UNSIGNED_REASON };
  return { status: "signed", alg: key.alg, keyId: key.keyId, value: base64(new Uint8Array(edSign(null, message, key.privateKey))) };
}

/** Verifiers by algorithm id (crypto-agility: a post-quantum one is added here under its own id). */
export const VERIFIERS: Record<string, SignatureVerifier> = {
  "ed25519-v1": (pub, msg, sig) => edVerify(null, msg, createPublicKey({ key: Buffer.from(pub), format: "der", type: "spki" }), sig),
};

/** A public key (PEM or base64 SPKI DER) as a trusted key. */
export function trustedKeyFrom(pemOrDer: string): TrustedKey {
  const v = pemOrDer.trim().replace(/\\n/g, "\n");
  const k = v.includes("BEGIN") ? createPublicKey({ key: v, format: "pem" }) : createPublicKey({ key: Buffer.from(v, "base64"), format: "der", type: "spki" });
  if (k.asymmetricKeyType !== "ed25519") throw new Error("not an Ed25519 public key");
  const der = new Uint8Array(k.export({ format: "der", type: "spki" }));
  return { keyId: keyIdOf(der), alg: SIGNATURE_ALG, publicKey: der };
}

/** The keys this deployment publishes and trusts: the signing key's public half, then any earlier keys. */
export function publishedKeys(env: NodeJS.ProcessEnv = process.env): TrustedKey[] {
  const out: TrustedKey[] = [];
  const k = signingKey(env);
  if (k) out.push({ keyId: k.keyId, alg: k.alg, publicKey: k.publicKeyDer });
  for (const x of (env.CLEARLINE_PACK_PUBLIC_KEYS ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    try { const t = trustedKeyFrom(x); if (!out.some((o) => o.keyId === t.keyId)) out.push(t); } catch { /* an unreadable entry is skipped */ }
  }
  return out;
}

export function publicKeyPem(der: Uint8Array): string {
  return String(createPublicKey({ key: Buffer.from(der), format: "der", type: "spki" }).export({ format: "pem", type: "spki" }));
}
