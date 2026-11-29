import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MerkleTree, type Leaf } from "@/lib/clearline/merkle";
import { auditEventHash, verifyAuditChain, ZERO_HASH, type CanonicalAuditEvent, type ChainEntry } from "@/lib/clearline/integrity/audit-chain";
import { utf8 } from "@/lib/clearline/integrity/bytes";
import { disclosureCommitment, rootStatement, statementText } from "@/lib/clearline/integrity/statements";
import { verifyBytes, type IntegrityRecord, type PackIntegrity, type RecordProof, type VerifyOptions } from "@/lib/clearline/integrity/verify";
import { readStoreZip, storeZip } from "@/lib/clearline/exports/zip";
import { canonicalJson } from "@/lib/clearline/integrity/canonical-json";
import { checkSignature } from "@/lib/clearline/integrity/algorithms";
import { VERIFIERS, keyIdOf, parseSigningKey, publishedKeys, signBytes, signingKey, trustedKeyFrom } from "@/server/integrity/signing";
import { sealPack } from "@/server/integrity/pack";

// @ts-expect-error -- plain JavaScript module (the auditor's script), no type declarations
import { verifyFile } from "../../../scripts/verify-pack.mjs";

const ORG = "0b9f0d1e-6a43-4c6b-9a3e-2b1f5c7d8e90";
const SCRIPT = path.resolve(__dirname, "../../../scripts/verify-pack.mjs");
let dir: string;
let pem: string, otherPem: string, keyPkcs8: string;
const saved = process.env.CLEARLINE_PACK_SIGNING_KEY;

beforeAll(() => {
  // a key generated at test time only; never written anywhere but this test's temp folder
  const k = generateKeyPairSync("ed25519");
  keyPkcs8 = String(k.privateKey.export({ format: "pem", type: "pkcs8" }));
  pem = String(k.publicKey.export({ format: "pem", type: "spki" }));
  otherPem = String(generateKeyPairSync("ed25519").publicKey.export({ format: "pem", type: "spki" }));
  process.env.CLEARLINE_PACK_SIGNING_KEY = keyPkcs8;
  dir = mkdtempSync(path.join(tmpdir(), "clearline-verify-"));
});
afterAll(() => { if (saved === undefined) delete process.env.CLEARLINE_PACK_SIGNING_KEY; else process.env.CLEARLINE_PACK_SIGNING_KEY = saved; rmSync(dir, { recursive: true, force: true }); });

const opts = (): VerifyOptions => ({ keys: publishedKeys(), verifiers: VERIFIERS });

function events(n: number): { entries: ChainEntry[]; events: CanonicalAuditEvent[] } {
  let prev = ZERO_HASH;
  const entries: ChainEntry[] = [], evs: CanonicalAuditEvent[] = [];
  for (let i = 1; i <= n; i++) {
    const e: CanonicalAuditEvent = { orgId: ORG, chainIndex: i, seq: 100 + i, engineId: i % 2 ? null : `eng-${i}`, source: "server", actorUserId: i % 3 ? "user-1" : null,
      action: "merchant_evidence_pack_exported", entityType: "payment", entityId: `SG-${1000 + i}`, summary: `Exported ✓ ${i} — Café 日本`,
      at: "2026-11-02T03:04:05.123000Z", chainedAt: `2026-11-02T03:04:${String(10 + i).padStart(2, "0")}.000001Z`, detailsText: i % 2 ? `{"n": ${i}, "sha256": "ab"}` : null };
    const hash = auditEventHash(prev, e);
    entries.push({ chainIndex: i, prevHash: prev, hash, hashAlg: "audit-chain-sha256-v1", event: e });
    evs.push(e);
    prev = hash;
  }
  return { entries, events: evs };
}

function buildPack(o: { unsigned?: boolean } = {}) {
  const { entries } = events(6);
  const leaves: Leaf[] = [...entries.map((x) => ({ kind: "audit", ref: String(x.chainIndex), value: x.hash })), { kind: "file", ref: "f1", value: "c".repeat(64) }];
  const tree = new MerkleTree(leaves);
  const statement = statementText(rootStatement({ organisation: ORG, day: "2026-11-02", root: tree.rootHex(), leafCount: tree.size, computedAt: "2026-11-03T00:05:00.000Z" }));
  const key = o.unsigned ? null : signingKey();
  const records: IntegrityRecord[] = entries.map((x, i) => ({ kind: "audit", ref: String(x.chainIndex), value: x.hash, day: "2026-11-02", leafIndex: i, treeSize: tree.size, proof: tree.proofHex(i),
    chain: { prevHash: x.prevHash, hashAlg: x.hashAlg, event: x.event! } }));
  records.push({ kind: "file", ref: "f1", value: "c".repeat(64), day: "2026-11-02", leafIndex: 6, treeSize: tree.size, proof: tree.proofHex(6), file: { name: "statement.csv" } });
  const integ: PackIntegrity = { type: "clearline.pack-integrity", v: 1, organisation: ORG, generatedAt: "2026-11-03T00:06:00.000Z", roots: [{ day: "2026-11-02", statement, signature: signBytes(utf8(statement), key) }], records };
  const saveKey = process.env.CLEARLINE_PACK_SIGNING_KEY;
  if (o.unsigned) delete process.env.CLEARLINE_PACK_SIGNING_KEY;
  try {
    return sealPack([{ name: "evidence-pack.json", data: '{"fictional":"Wool World Pty Ltd"}\n' }, { name: "evidence-pack.pdf", data: new Uint8Array([37, 80, 68, 70, 1, 2, 3]) }], { type: "clearline.evidence-pack", organisationId: ORG }, integ, "2026-11-03");
  } finally { if (o.unsigned) process.env.CLEARLINE_PACK_SIGNING_KEY = saveKey; }
}

/** Rewrite one file of a pack (a tamperer who does not hold the key). */
function tamper(zip: Uint8Array, name: string, change: (s: string) => string): Uint8Array {
  const files = readStoreZip(zip);
  files.set(name, utf8(change(new TextDecoder().decode(files.get(name)!))));
  return storeZip([...files].map(([n, data]) => ({ name: n, data })), "2026-11-03");
}

const both = (bytes: Uint8Array, key: string | null = pem) => ({ ts: verifyBytes(bytes, key === pem ? opts() : { keys: key ? [trustedKeyFrom(key)] : [], verifiers: VERIFIERS }), js: verifyFile(bytes, key) as { status: string; checks: { ok: boolean | null }[] } });

describe("signing key", () => {
  it("reads PKCS#8 PEM (also with \\n escapes) or base64 DER; the key id is the public key's fingerprint", () => {
    const k = parseSigningKey(keyPkcs8);
    expect(k.keyId).toMatch(/^ed25519:[0-9a-f]{32}$/);
    expect(parseSigningKey(keyPkcs8.replace(/\n/g, "\\n")).keyId).toBe(k.keyId);
    const der = Buffer.from(keyPkcs8.replace(/-----[^-]+-----|\s/g, ""), "base64").toString("base64");
    expect(parseSigningKey(der).keyId).toBe(k.keyId);
    expect(keyIdOf(k.publicKeyDer)).toBe(trustedKeyFrom(pem).keyId);
    expect(() => parseSigningKey("not a key")).toThrow(/PKCS#8/);
  });

  it("with no key configured a signature says UNSIGNED, and verification dispatches on the algorithm id", () => {
    expect(signBytes(utf8("x"), null)).toMatchObject({ status: "UNSIGNED" });
    const sig = signBytes(utf8("hello"));
    expect(sig.status).toBe("signed");
    if (sig.status !== "signed") return;
    const raw = Buffer.from(sig.value, "base64");
    expect(checkSignature("ed25519-v1", sig.keyId, utf8("hello"), raw, publishedKeys(), VERIFIERS)).toBe("valid");
    expect(checkSignature("ed25519-v1", sig.keyId, utf8("hellO"), raw, publishedKeys(), VERIFIERS)).toBe("invalid");
    expect(checkSignature("ml-dsa-65-v1", sig.keyId, utf8("hello"), raw, publishedKeys(), VERIFIERS)).toBe("unsupported_alg");
    expect(checkSignature("ed25519-v1", "ed25519:0000", utf8("hello"), raw, publishedKeys(), VERIFIERS)).toBe("unknown_key");
  });
});

describe("audit chain (TypeScript side)", () => {
  it("a chain verifies; altering an old event, a link or deleting one breaks it at that index", () => {
    const { entries } = events(8);
    expect(verifyAuditChain(entries)).toMatchObject({ ok: true, entries: 8, withContent: 8 });
    const changed = entries.map((x) => (x.chainIndex === 2 && x.event ? { ...x, event: { ...x.event, summary: "Exported 2" } } : x));
    expect(verifyAuditChain(changed)).toMatchObject({ ok: false, firstBreak: 2, reason: "event content does not match its hash" });
    expect(verifyAuditChain(entries.filter((x) => x.chainIndex !== 4))).toMatchObject({ ok: false, firstBreak: 4, reason: "missing entry" });
    // an event erased on purpose keeps its links: still verifies
    const erased = entries.map((x) => (x.chainIndex === 4 ? { chainIndex: 4, prevHash: x.prevHash, hash: x.hash, hashAlg: x.hashAlg, event: null, erased: "retention" } as ChainEntry : x));
    expect(verifyAuditChain(erased)).toMatchObject({ ok: true, erased: 1, withContent: 7 });
    expect(verifyAuditChain(entries, 1)).toMatchObject({ ok: false, reason: "event(s) inserted without a chain link" });
  });
});

describe("pack verification: the Verify page's checks and the offline script agree", () => {
  it("a signed pack verifies, in TypeScript and in scripts/verify-pack.mjs", () => {
    const p = buildPack();
    expect(p.signed).toBe(true);
    const { ts, js } = both(p.body);
    expect(ts.status, JSON.stringify(ts.checks.filter((c) => c.ok !== true))).toBe("verified");
    expect(js.status).toBe("verified");
    expect(ts.checks.length).toBe(js.checks.length);
    expect(ts.checks.filter((c) => c.label.startsWith("Audit event")).length).toBe(6);
  });

  it("an unsigned pack is UNSIGNED, never verified", () => {
    const p = buildPack({ unsigned: true });
    expect(p.signed).toBe(false);
    expect(JSON.parse(new TextDecoder().decode(readStoreZip(p.body).get("signature.json")!)).signature.status).toBe("UNSIGNED");
    const { ts, js } = both(p.body);
    // the roots inside are signed, but the pack itself is not: the whole is UNSIGNED, never "verified"
    expect(ts.status).toBe("unsigned");
    expect(js.status).toBe("unsigned");
    const allUnsigned = (() => {
      const save = process.env.CLEARLINE_PACK_SIGNING_KEY;
      delete process.env.CLEARLINE_PACK_SIGNING_KEY;
      try {
        const { entries } = events(2);
        const tree = new MerkleTree(entries.map((x) => ({ kind: "audit", ref: String(x.chainIndex), value: x.hash })));
        const statement = statementText(rootStatement({ organisation: ORG, day: "2026-11-02", root: tree.rootHex(), leafCount: 2, computedAt: "2026-11-03T00:00:00.000Z" }));
        return sealPack([], {}, { type: "clearline.pack-integrity", v: 1, organisation: ORG, generatedAt: "x", roots: [{ day: "2026-11-02", statement, signature: signBytes(utf8(statement), null) }],
          records: entries.map((x, i) => ({ kind: "audit", ref: String(x.chainIndex), value: x.hash, day: "2026-11-02", leafIndex: i, treeSize: 2, proof: tree.proofHex(i), chain: { prevHash: x.prevHash, hashAlg: x.hashAlg, event: x.event! } })) }, "2026-11-03");
      } finally { process.env.CLEARLINE_PACK_SIGNING_KEY = save; }
    })();
    const r = both(allUnsigned.body);
    expect(r.ts.status).toBe("unsigned");
    expect(r.js.status).toBe("unsigned");
  });

  it("detects a changed file, a changed audit event, a changed proof, a changed root and the wrong key", () => {
    const p = buildPack();
    const cases: [string, Uint8Array, string | null][] = [
      ["file", tamper(p.body, "evidence-pack.json", (s) => s.replace("Wool", "Wolf")), pem],
      ["event", tamper(p.body, "integrity.json", (s) => s.replace("Exported ✓ 3", "Exported ✓ 9")), pem],
      ["proof", tamper(p.body, "integrity.json", (s) => { const j = JSON.parse(s); j.records[1].proof[0] = "0".repeat(64); return JSON.stringify(j); }), pem],
      ["root", tamper(p.body, "integrity.json", (s) => { const j = JSON.parse(s); j.roots[0].statement = j.roots[0].statement.replace(/"leafCount":7/, '"leafCount":8'); return JSON.stringify(j); }), pem],
      ["manifest", tamper(p.body, "manifest.json", (s) => s.replace('"clearline.evidence-pack"', '"clearline.evidence-pak"')), pem],
      ["wrong key", p.body, otherPem],
    ];
    for (const [name, bytes, key] of cases) {
      const r = both(bytes, key);
      expect(r.ts.status, name).toBe("failed");
      expect(r.js.status, name).toBe("failed");
    }
    // a file added to the archive but not to the manifest
    const files = readStoreZip(p.body);
    files.set("extra.csv", utf8("a,b\n"));
    expect(both(storeZip([...files].map(([name, data]) => ({ name, data })), "2026-11-03")).ts.status).toBe("failed");
  });

  it("an unknown algorithm id is 'unsupported', not valid and not tampered", () => {
    const p = buildPack();
    const b = tamper(p.body, "integrity.json", (s) => { const j = JSON.parse(s); j.records[0].chain.hashAlg = "audit-chain-sha3-v2"; return JSON.stringify(j); });
    // the integrity file changed, so the manifest no longer matches: rebuild a consistent pack around the change instead
    void b;
    const files = readStoreZip(p.body);
    const integ = JSON.parse(new TextDecoder().decode(files.get("integrity.json")!)) as PackIntegrity;
    integ.records[0].chain!.hashAlg = "audit-chain-sha3-v2";
    const re = sealPack([{ name: "evidence-pack.json", data: files.get("evidence-pack.json")! }], {}, integ, "2026-11-03");
    const r = both(re.body);
    expect(r.ts.status).toBe("unsupported");
    expect(r.js.status).toBe("unsupported");
  });

  it("the script's command line: 0 verified, 1 failed, 2 without a key; prints PASS/FAIL lines", () => {
    const p = buildPack();
    const zip = path.join(dir, "pack.zip"), bad = path.join(dir, "bad.zip"), key = path.join(dir, "key.pem");
    writeFileSync(zip, p.body); writeFileSync(key, pem); writeFileSync(bad, tamper(p.body, "evidence-pack.json", (s) => s + " "));
    const run = (args: string[]) => { try { return { code: 0, out: execFileSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" }) }; } catch (e) { const x = e as { status: number; stdout: string }; return { code: x.status, out: x.stdout }; } };
    const ok = run([zip, "--public-key", key]);
    expect(ok.code).toBe(0);
    expect(ok.out).toMatch(/VERIFIED \(pack, key ed25519:/);
    const f = run([bad, "--public-key", key]);
    expect(f.code).toBe(1);
    expect(f.out).toMatch(/FAIL {2}File evidence-pack.json/);
    expect(run([zip]).code).toBe(2);
    expect(run([]).code).toBe(2);
  });
});

describe("record proofs (selective disclosure)", () => {
  function proof(): RecordProof {
    const text = canonicalJson({ kind: "payment", orderId: "SG-1001", invoice: { amountMinor: "125000", currency: "SGD" }, match: { decision: "matched" } });
    const salt = "a1".repeat(32), id = "7d1c0a52-7c55-4a8c-9a59-8b5e0c6f1d2e";
    const commitment = disclosureCommitment("payment", id, salt, text);
    const leaves: Leaf[] = [{ kind: "audit", ref: "1", value: "b".repeat(64) }, { kind: "disclosure", ref: id, value: commitment }, { kind: "file", ref: "u", value: "d".repeat(64) }];
    const tree = new MerkleTree(leaves);
    const statement = statementText(rootStatement({ organisation: ORG, day: "2026-11-29", root: tree.rootHex(), leafCount: 3, computedAt: "2026-11-29T10:00:00.000Z" }));
    return { type: "clearline.record-proof", v: 1, organisation: ORG, note: "n", record: { kind: "payment", id: "SG-1001", text }, salt, commitment, hashAlg: "disclosure-sha256-v1",
      leaf: leaves[1], day: "2026-11-29", leafIndex: 1, treeSize: 3, proof: tree.proofHex(1), root: { statement, signature: signBytes(utf8(statement)) } };
  }
  it("verifies; a changed record, salt or proof fails, in both verifiers", () => {
    const enc = (p: RecordProof) => utf8(JSON.stringify(p));
    const p = proof();
    expect(both(enc(p)).ts.status, JSON.stringify(both(enc(p)).ts.checks)).toBe("verified");
    expect(both(enc(p)).js.status).toBe("verified");
    for (const bad of [{ ...p, record: { ...p.record, text: p.record.text.replace("125000", "125001") } }, { ...p, salt: "a2".repeat(32) }, { ...p, proof: [p.proof[1], p.proof[0]] }]) {
      expect(both(enc(bad)).ts.status).toBe("failed");
      expect(both(enc(bad)).js.status).toBe("failed");
    }
  });
  it("the proof reveals no other leaf's content: only hashes besides the record itself", () => {
    const s = JSON.stringify(proof());
    expect(s).not.toMatch(/"kind":"audit"|"kind":"file"/);
  });
});
