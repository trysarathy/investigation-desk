/**
 * Crypto-agility (ledger-grade part 7): every stored hash, tree and signature names its algorithm and version, and
 * verification dispatches on that id. A new algorithm (for example a post-quantum ML-DSA signature) is added as a new
 * id next to the old ones; records made with an old id keep verifying with the old code. An id this build does not
 * know is reported as "unsupported", never as valid and never as tampered. docs/CRYPTO_AGILITY.md.
 */
export const HASH_ALGS = ["sha256-v1"] as const;
export const AUDIT_CHAIN_ALGS = ["audit-chain-sha256-v1"] as const;
export const TREE_ALGS = ["merkle-sha256-rfc6962-v1"] as const;
export const LEAF_ALGS = ["clearline-leaf-v1"] as const;
export const DISCLOSURE_ALGS = ["disclosure-sha256-v1"] as const;
export const SIGNATURE_ALGS = ["ed25519-v1"] as const;

export type HashAlg = (typeof HASH_ALGS)[number];
export type SignatureAlg = (typeof SIGNATURE_ALGS)[number];

export const HASH_ALG: HashAlg = "sha256-v1";
export const AUDIT_CHAIN_ALG = "audit-chain-sha256-v1";
export const TREE_ALG = "merkle-sha256-rfc6962-v1";
export const LEAF_ALG = "clearline-leaf-v1";
export const DISCLOSURE_ALG = "disclosure-sha256-v1";
export const SIGNATURE_ALG: SignatureAlg = "ed25519-v1";

export const knownAlg = (list: readonly string[], id: unknown): boolean => typeof id === "string" && list.includes(id);

export type SignatureCheck = "valid" | "invalid" | "unknown_key" | "unsupported_alg";

/**
 * A signature verifier for one algorithm: (public key in the algorithm's own encoding, message, signature) → valid?
 * The server and the tests plug in Node's crypto (src/server/integrity/signing.ts); nothing here needs a private key.
 */
export type SignatureVerifier = (publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array) => boolean;

/** Public keys by key id, each with its algorithm (a key id names exactly one key). */
export interface TrustedKey { keyId: string; alg: string; publicKey: Uint8Array }

export function checkSignature(alg: unknown, keyId: unknown, message: Uint8Array, signature: Uint8Array, keys: readonly TrustedKey[],
  verifiers: Partial<Record<string, SignatureVerifier>>): SignatureCheck {
  if (typeof alg !== "string" || !verifiers[alg]) return "unsupported_alg";
  const k = keys.find((x) => x.keyId === keyId && x.alg === alg);
  if (!k) return "unknown_key";
  try { return verifiers[alg]!(k.publicKey, message, signature) ? "valid" : "invalid"; } catch { return "invalid"; }
}
