import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { MerkleTree, inclusionProof, leafData, leafHash, merkleRoot, nodeHash, rootFromInclusionProof, verifyInclusion, verifyLeafInclusionHex } from "@/lib/clearline/merkle";
import { canonicalJson } from "@/lib/clearline/integrity/canonical-json";
import { field, toHex } from "@/lib/clearline/integrity/bytes";

const h = (...parts: (Uint8Array | number[])[]) => { const x = createHash("sha256"); for (const p of parts) x.update(Uint8Array.from(p)); return new Uint8Array(x.digest()); };
const leaves = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: i % 3 === 0 ? "audit" : i % 3 === 1 ? "file" : "disclosure", ref: String(i + 1), value: toHex(h([i])) }));

/** A second, independent RFC 6962 implementation (iterative, Node's crypto) to compare with. */
function referenceRoot(hashes: Uint8Array[]): Uint8Array {
  if (hashes.length === 0) return h([]);
  if (hashes.length === 1) return hashes[0];
  let k = 1; while (k * 2 < hashes.length) k *= 2;
  return h([1], referenceRoot(hashes.slice(0, k)), referenceRoot(hashes.slice(k)));
}

describe("merkle (RFC 6962, domain separated)", () => {
  it("leaf and node hashes are domain separated: 0x00 leaf, 0x01 node", () => {
    const d = leafData({ kind: "audit", ref: "1", value: "ab" });
    expect(toHex(leafHash({ kind: "audit", ref: "1", value: "ab" }))).toBe(toHex(h([0], d)));
    const a = h([7]), b = h([8]);
    expect(toHex(nodeHash(a, b))).toBe(toHex(h([1], a, b)));
    // a node can never be passed off as a leaf of the same bytes
    expect(toHex(nodeHash(a, b))).not.toBe(toHex(h([0], a, b)));
  });

  it("the empty tree is SHA-256 of nothing; one leaf is its own hash", () => {
    expect(toHex(merkleRoot([]))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    const l = leafHash(leaves(1)[0]);
    expect(toHex(merkleRoot([l]))).toBe(toHex(l));
  });

  it("matches an independent implementation and every inclusion proof verifies, for sizes 1 to 40", () => {
    for (let n = 1; n <= 40; n++) {
      const t = new MerkleTree(leaves(n));
      expect(t.rootHex(), `n=${n}`).toBe(toHex(referenceRoot(t.hashes)));
      for (let i = 0; i < n; i++) {
        const proof = inclusionProof(t.hashes, i);
        expect(verifyInclusion(t.hashes[i], i, n, proof, merkleRoot(t.hashes)), `n=${n} i=${i}`).toBe(true);
        expect(verifyLeafInclusionHex(t.leaves[i], i, n, t.proofHex(i), t.rootHex())).toBe(true);
      }
    }
  });

  it("refuses a changed leaf, a wrong index, a wrong size, a truncated or extended proof", () => {
    const t = new MerkleTree(leaves(13));
    const root = t.rootHex();
    const p = t.proofHex(6);
    expect(verifyLeafInclusionHex({ ...t.leaves[6], value: t.leaves[5].value }, 6, 13, p, root)).toBe(false);
    expect(verifyLeafInclusionHex(t.leaves[6], 7, 13, p, root)).toBe(false);
    // the size is bound by the signed root statement (leafCount); a proof alone binds it only where its shape changes
    expect(verifyLeafInclusionHex(t.leaves[12], 12, 14, t.proofHex(12), root)).toBe(false);
    expect(verifyLeafInclusionHex(t.leaves[6], 6, 13, p.slice(1), root)).toBe(false);
    expect(verifyLeafInclusionHex(t.leaves[6], 6, 13, [...p, p[0]], root)).toBe(false);
    expect(rootFromInclusionProof(t.hashes[0], 13, 13, [])).toBeNull();
    expect(verifyLeafInclusionHex(t.leaves[6], 6, 13, ["zz"], root)).toBe(false);
  });

  it("typed leaves cannot be confused: same value, different kind or ref, different leaf", () => {
    const v = toHex(h([1]));
    const a = toHex(leafHash({ kind: "file", ref: "x", value: v })), b = toHex(leafHash({ kind: "audit", ref: "x", value: v })), c = toHex(leafHash({ kind: "file", ref: "y", value: v }));
    expect(new Set([a, b, c]).size).toBe(3);
    // the length prefix keeps "a"+"bc" apart from "ab"+"c"
    expect(toHex(leafHash({ kind: "a", ref: "bc", value: v }))).not.toBe(toHex(leafHash({ kind: "ab", ref: "c", value: v })));
  });
});

describe("canonical form", () => {
  it("canonical JSON sorts keys, drops undefined, keeps unicode, refuses non-JSON", () => {
    expect(canonicalJson({ b: 1, a: [true, null, "é ✓ 日本"], c: undefined, d: { z: "1", y: "2" } })).toBe('{"a":[true,null,"é ✓ 日本"],"b":1,"d":{"y":"2","z":"1"}}');
    expect(() => canonicalJson({ x: Number.NaN })).toThrow();
    expect(() => canonicalJson({ x: () => 1 })).toThrow();
  });

  it("fields: 0x00 for null, 0x01 + uint32 BE length + UTF-8", () => {
    expect([...field(null)]).toEqual([0]);
    expect([...field("")]).toEqual([1, 0, 0, 0, 0]);
    expect([...field("é")]).toEqual([1, 0, 0, 0, 2, 0xc3, 0xa9]);
  });
});
