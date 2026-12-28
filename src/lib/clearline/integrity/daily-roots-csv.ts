import { fromBase64, toHex } from "./bytes";

/** B261: a stored daily Merkle root, as `recentRoots` reads it (exact text, ISO times in UTC). */
export interface DailyRootRecord {
  day: string;
  root: string;
  leafCount: number;
  treeAlg: string;
  leafAlg: string;
  statement: string;
  signature: string | null;
  sigAlg: string | null;
  keyId: string;
  computedBy: string;
  computedAt: string;
}

/** B261: the columns of Evidence > "Tamper-evident records" "Export CSV". */
export const DAILY_ROOTS_CSV_HEADER = ["day", "records", "root", "signed", "key_id", "sig_alg", "signature_hex", "sealed", "computed_at", "tree_alg", "leaf_alg", "statement"] as const;

/**
 * B261: one row per daily root, in the order the Evidence page lists them (newest day first, newest root first within a
 * day), with the page's words ("Signed" or "UNSIGNED", "Sealed after the day" or "So far that day") and, so an auditor
 * can check each signature offline with the published key, the full root, the exact signed statement and the signature.
 * The signature is written as hex, not the stored base64: base64 may start with "+", which the CSV formula guard would
 * prefix with "'" and so change the bytes; hex never does. An unsigned root has empty signature cells, never a made-up
 * one. Pure: it seals nothing.
 */
export function dailyRootsCsvRows(roots: readonly DailyRootRecord[]): string[][] {
  return [[...DAILY_ROOTS_CSV_HEADER], ...roots.map((r) => [
    r.day, String(r.leafCount), r.root, r.signature ? "Signed" : "UNSIGNED", r.keyId, r.signature ? r.sigAlg ?? "" : "", r.signature ? toHex(fromBase64(r.signature)) : "",
    r.computedBy === "job" ? "Sealed after the day" : "So far that day", r.computedAt, r.treeAlg, r.leafAlg, r.statement,
  ])];
}
