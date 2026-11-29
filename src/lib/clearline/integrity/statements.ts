/**
 * The documents Clearline signs or commits to, in one place (their canonical bytes are canonicalJson of these shapes):
 *  - a daily root statement (the Merkle root of an organisation's UTC day, drizzle/0093);
 *  - a pack signature (over the pack's manifest.json bytes);
 *  - a disclosure commitment (one record, a per-record random salt; ledger-grade part 5);
 *  - an approval statement (who approved what, when, under which rule and second factor).
 * A signature is either { status: "signed", alg, keyId, value } or { status: "UNSIGNED", reason }: an unsigned
 * document says so and is never presented as signed.
 */
import { DISCLOSURE_ALG, LEAF_ALG, TREE_ALG } from "./algorithms";
import { concat, field, sha256, toHex, utf8 } from "./bytes";
import { canonicalJson } from "./canonical-json";

export type Signature = { status: "signed"; alg: string; keyId: string; value: string } | { status: "UNSIGNED"; reason: string };
export const UNSIGNED_REASON = "No Clearline signing key is configured (CLEARLINE_PACK_SIGNING_KEY), so this was not signed. Hashes and proofs can still be checked, but nobody vouches for them.";

export interface RootStatement {
  type: "clearline.daily-root"; v: 1; organisation: string; day: string; root: string; leafCount: number;
  treeAlg: string; leafAlg: string; computedAt: string;
}
export const rootStatement = (o: { organisation: string; day: string; root: string; leafCount: number; computedAt: string }): RootStatement =>
  ({ type: "clearline.daily-root", v: 1, organisation: o.organisation, day: o.day, root: o.root, leafCount: o.leafCount, treeAlg: TREE_ALG, leafAlg: LEAF_ALG, computedAt: o.computedAt });

/** A signed (or unsigned) statement as stored and shipped: the exact canonical text and its signature. */
export interface SignedStatement { statement: string; signature: Signature }

/** The disclosure commitment: SHA-256(utf8("clearline-disclosure-v1") || F(kind) || F(disclosure id = the leaf ref) || F(salt hex) || F(record text)). */
export function disclosureCommitment(kind: string, id: string, saltHex: string, recordText: string, alg: string = DISCLOSURE_ALG): string {
  if (alg !== DISCLOSURE_ALG) throw new Error(`unsupported disclosure algorithm: ${alg}`);
  return toHex(sha256(concat(utf8("clearline-disclosure-v1"), field(kind), field(id), field(saltHex), field(recordText))));
}

export interface ApprovalStatement {
  type: "clearline.approval-statement"; v: 1; organisation: string;
  decision: { id: string; requestId: string; decision: string; reason: string; decidedAt: string };
  approver: { userId: string; name: string; sessionIdSha256: string | null; secondFactorVerifiedAt: string | null; reauthenticatedAt: string | null };
  subject: { kind: string; id: string; version: number; payloadSha256: string; payloadSha256Alg: string; amountMinor: string | null; currency: string | null };
  rules: { ruleSetVersion: string; requestVersion: number };
}
export const statementText = (s: unknown): string => canonicalJson(s);
