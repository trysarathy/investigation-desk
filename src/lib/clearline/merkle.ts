/**
 * Merkle trees as RFC 6962 / RFC 9162 (Certificate Transparency), with SHA-256 and domain separation:
 *   leaf hash = SHA-256(0x00 || leaf data)        node hash = SHA-256(0x01 || left || right)
 *   MTH({}) = SHA-256(""), MTH(D[n]) splits at k, the largest power of two smaller than n.
 * Algorithm id "merkle-sha256-rfc6962-v1" (src/lib/clearline/integrity/algorithms.ts). Pure; runs anywhere.
 *
 * Clearline's leaves (the daily roots, drizzle/0093) are typed records: leaf data =
 *   utf8("clearline-leaf-v1") || F(kind) || F(ref) || F(value)        (F: src/lib/clearline/integrity/bytes.ts field())
 * so an audit event's hash, a file's SHA-256 and a disclosure commitment can never be confused with one another.
 */
import { concat, field, fromHex, sameBytes, sha256, toHex, utf8 } from "./integrity/bytes";

export interface Leaf { kind: string; ref: string; value: string }

export const leafData = (l: Leaf): Uint8Array => concat(utf8("clearline-leaf-v1"), field(l.kind), field(l.ref), field(l.value));
export const hashLeafData = (data: Uint8Array): Uint8Array => sha256(concat(new Uint8Array([0]), data));
export const leafHash = (l: Leaf): Uint8Array => hashLeafData(leafData(l));
export const nodeHash = (left: Uint8Array, right: Uint8Array): Uint8Array => sha256(concat(new Uint8Array([1]), left, right));

const split = (n: number) => { let k = 1; while (k * 2 < n) k *= 2; return k; };

/** MTH over leaf hashes. */
export function merkleRoot(leafHashes: readonly Uint8Array[]): Uint8Array {
  const rec = (lo: number, hi: number): Uint8Array => {
    const n = hi - lo;
    if (n === 0) return sha256(new Uint8Array(0));
    if (n === 1) return leafHashes[lo];
    const k = split(n);
    return nodeHash(rec(lo, lo + k), rec(lo + k, hi));
  };
  return rec(0, leafHashes.length);
}

/** The audit path PATH(m, D[n]) for leaf `index` (RFC 6962 §2.1.1): sibling hashes from the leaf up. */
export function inclusionProof(leafHashes: readonly Uint8Array[], index: number): Uint8Array[] {
  if (!Number.isInteger(index) || index < 0 || index >= leafHashes.length) throw new Error("leaf index out of range");
  const rec = (m: number, lo: number, hi: number): Uint8Array[] => {
    const n = hi - lo;
    if (n <= 1) return [];
    const k = split(n);
    return m < k ? [...rec(m, lo, lo + k), merkleRoot(leafHashes.slice(lo + k, hi))] : [...rec(m - k, lo + k, hi), merkleRoot(leafHashes.slice(lo, lo + k))];
  };
  return rec(index, 0, leafHashes.length);
}

/** The root an inclusion proof leads to (RFC 9162 §2.1.3.2), or null when the proof's shape is wrong for the size. */
export function rootFromInclusionProof(leaf: Uint8Array, index: number, treeSize: number, proof: readonly Uint8Array[]): Uint8Array | null {
  if (!Number.isInteger(index) || !Number.isInteger(treeSize) || index < 0 || index >= treeSize) return null;
  let fn = index, sn = treeSize - 1, r = leaf;
  for (const p of proof) {
    if (sn === 0) return null;
    if (fn % 2 === 1 || fn === sn) {
      r = nodeHash(p, r);
      if (fn % 2 === 0) while (fn % 2 === 0 && fn !== 0) { fn = Math.floor(fn / 2); sn = Math.floor(sn / 2); }
    } else {
      r = nodeHash(r, p);
    }
    fn = Math.floor(fn / 2); sn = Math.floor(sn / 2);
  }
  return sn === 0 ? r : null;
}

export function verifyInclusion(leaf: Uint8Array, index: number, treeSize: number, proof: readonly Uint8Array[], root: Uint8Array): boolean {
  const r = rootFromInclusionProof(leaf, index, treeSize, proof);
  return r !== null && sameBytes(r, root);
}

/** A tree over typed leaves, with hex helpers for storage and packs. */
export class MerkleTree {
  readonly hashes: Uint8Array[];
  constructor(readonly leaves: readonly Leaf[]) { this.hashes = leaves.map(leafHash); }
  get size() { return this.leaves.length; }
  rootHex(): string { return toHex(merkleRoot(this.hashes)); }
  indexOf(kind: string, ref: string): number { return this.leaves.findIndex((l) => l.kind === kind && l.ref === ref); }
  proofHex(index: number): string[] { return inclusionProof(this.hashes, index).map(toHex); }
}

/** Verify a hex-encoded inclusion proof of a typed leaf against a hex root. */
export function verifyLeafInclusionHex(leaf: Leaf, index: number, treeSize: number, proofHex: readonly string[], rootHex: string): boolean {
  try { return verifyInclusion(leafHash(leaf), index, treeSize, proofHex.map(fromHex), fromHex(rootHex)); } catch { return false; }
}
