import "server-only";
import { verifyBytes, type VerifyResult } from "@/lib/clearline/integrity/verify";
import { VERIFIERS, publicKeyPem, publishedKeys } from "./signing";

/**
 * The public "Verify a pack" service (/control/verify, POST /api/control/verify): no sign-in, no database, no account
 * data. It checks the uploaded pack or proof against the files themselves and the Clearline public key(s) this
 * deployment publishes (GET /api/control/verify/public-key). The private key is never read here beyond deriving its
 * public half.
 */
export const MAX_VERIFY_BYTES = 25 * 1024 * 1024;

export function verifyUpload(bytes: Uint8Array): VerifyResult {
  return verifyBytes(bytes, { keys: publishedKeys(), verifiers: VERIFIERS });
}

export function publishedKeyList(): { keyId: string; alg: string; pem: string }[] {
  return publishedKeys().map((k) => ({ keyId: k.keyId, alg: k.alg, pem: publicKeyPem(k.publicKey) }));
}
