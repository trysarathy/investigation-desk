import "server-only";
import type { Tx } from "./db/client";
import { cipherFor } from "./crypto/org-keys";
import { FieldCryptoError, SEALED } from "./crypto/envelope";
import { kmsFromEnv } from "./crypto/kms";
import { open as openLegacy, seal as sealLegacy, SealBroken, tokenKey, tokenKeyConfigured, type SealContext } from "@/lib/accounting/connect/seal";

/**
 * Platform plan C2: ledger OAuth tokens sealed with the organisation's own data key, held under the KMS
 * (org-keys.ts, CLEARLINE_KMS_KEYS or a hosted KMS), like every other sensitive field. The value is bound to the
 * organisation, the connection and the field (the envelope's additional data), so a token copied to another row or
 * column does not open.
 *
 * Tokens sealed before C2 with CLEARLINE_LEDGER_TOKEN_KEY ("v1." format) still open while that key is set, and are
 * sealed again under the KMS the next time they are written (every refresh writes both tokens; Xero's access token
 * lasts 30 minutes). With no KMS configured, the old key is used for new tokens as before; with neither, nothing is
 * connected (fail closed).
 */
export const TOKEN_TABLE = "ledger_tokens";

export interface TokenCipher {
  /** "kms" when new tokens are sealed under the organisation's KMS data key; "legacy" under CLEARLINE_LEDGER_TOKEN_KEY. */
  readonly kind: "kms" | "legacy";
  seal(plain: string, c: SealContext): string;
  open(sealed: string, c: SealContext): string;
}

/** True when tokens can be sealed at all (a KMS, or the old token key). */
export const ledgerSealingConfigured = (env: Record<string, string | undefined> = process.env) => !!kmsFromEnv(env) || tokenKeyConfigured(env);

export async function tokenCipher(tx: Tx, orgId: string, env: Record<string, string | undefined> = process.env): Promise<TokenCipher> {
  const kms = kmsFromEnv(env);
  const legacyKey = tokenKeyConfigured(env) ? tokenKey(env) : null;
  const openOld = (sealed: string, c: SealContext) => {
    if (!legacyKey) throw new SealBroken("a ledger token sealed with the old key cannot be opened: CLEARLINE_LEDGER_TOKEN_KEY is not set");
    return openLegacy(sealed, c, legacyKey);
  };
  if (!kms) {
    const k = tokenKey(env); // throws TokenKeyMissing: nothing is connected without a key
    return { kind: "legacy", seal: (p, c) => sealLegacy(p, c, k), open: (s, c) => (SEALED.test(s) ? fail() : openOld(s, c)) };
  }
  const cipher = await cipherFor(tx, orgId, "write", kms);
  if (!cipher) throw new FieldCryptoError("This organisation's keys could not be created.");
  const check = (c: SealContext) => { if (c.orgId !== orgId) throw new SealBroken("a ledger token belongs to another organisation"); };
  return {
    kind: "kms",
    seal: (p, c) => { check(c); return cipher.seal(TOKEN_TABLE, c.field, c.connectionId, p); },
    open: (s, c) => {
      check(c);
      if (!SEALED.test(s)) return openOld(s, c);
      try { return cipher.open(TOKEN_TABLE, c.field, c.connectionId, s); } catch { throw new SealBroken("a sealed ledger token did not open (wrong row, field or key)"); }
    },
  };
}
function fail(): never { throw new SealBroken("a ledger token sealed under the KMS cannot be opened: no KMS is configured"); }
