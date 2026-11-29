#!/usr/bin/env node
/**
 * Clearline offline pack verifier (ledger-grade part 4). Plain Node.js (18+), no dependencies, no network, no account.
 *
 *   node scripts/verify-pack.mjs <pack.zip | proof.json> --public-key <clearline-public-key.pem> [--json]
 *
 * Checks, for a pack (ZIP written by Clearline: STORE entries only):
 *   1. every file listed in manifest.json has the SHA-256 the manifest gives, and nothing unlisted is in the archive;
 *   2. signature.json is an Ed25519 signature over manifest.json's exact bytes by the given public key (or says UNSIGNED);
 *   3. integrity.json: every daily root statement is signed by that key; every audit event's canonical fields give its
 *      chain hash; every record's leaf has an RFC 6962 inclusion proof leading to its day's signed root.
 * For a record proof (JSON): the record and salt give the committed hash, the commitment is in the signed daily root.
 *
 * The public key is the one Clearline publishes (the Verify page, /api/control/verify/public-key); its key id is
 * "ed25519:" + the first 32 hex of SHA-256 of its SPKI DER. Get it from Clearline independently of the pack.
 *
 * Exit code: 0 verified; 1 failed (something does not match); 2 not fully verified (UNSIGNED, no --public-key, an
 * unsupported algorithm id) or bad usage. This file mirrors src/lib/clearline/integrity (tests keep them in agreement).
 */
import { createHash, createPublicKey, verify as edVerify } from "node:crypto";
import { readFileSync } from "node:fs";

const sha256 = (...parts) => { const h = createHash("sha256"); for (const p of parts) h.update(p); return new Uint8Array(h.digest()); };
const hex = (b) => Buffer.from(b).toString("hex");
const unhex = (h) => { if (typeof h !== "string" || !/^(?:[0-9a-f]{2})*$/.test(h)) throw new Error("not hex"); return new Uint8Array(Buffer.from(h, "hex")); };
const utf8 = (s) => new Uint8Array(Buffer.from(s, "utf8"));
const field = (x) => {
  if (x === null || x === undefined) return new Uint8Array([0]);
  const b = utf8(String(x)), out = new Uint8Array(5 + b.length);
  out[0] = 1; new DataView(out.buffer).setUint32(1, b.length); out.set(b, 5);
  return out;
};
const cat = (...ps) => { const out = new Uint8Array(ps.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of ps) { out.set(p, o); o += p.length; } return out; };

// --- Merkle (RFC 6962 / 9162) -----------------------------------------------------------------------------------
const leafHash = (l) => sha256(new Uint8Array([0]), utf8("clearline-leaf-v1"), field(l.kind), field(l.ref), field(l.value));
const nodeHash = (a, b) => sha256(new Uint8Array([1]), a, b);
function rootFromProof(leaf, index, size, proof) {
  if (!Number.isInteger(index) || !Number.isInteger(size) || index < 0 || index >= size) return null;
  let fn = index, sn = size - 1, r = leaf;
  for (const p of proof) {
    if (sn === 0) return null;
    if (fn % 2 === 1 || fn === sn) {
      r = nodeHash(p, r);
      if (fn % 2 === 0) while (fn % 2 === 0 && fn !== 0) { fn = Math.floor(fn / 2); sn = Math.floor(sn / 2); }
    } else r = nodeHash(r, p);
    fn = Math.floor(fn / 2); sn = Math.floor(sn / 2);
  }
  return sn === 0 ? r : null;
}
function included(leaf, rec, rootHex) {
  try { const r = rootFromProof(leafHash(leaf), rec.leafIndex, rec.treeSize, rec.proof.map(unhex)); return r !== null && hex(r) === rootHex; } catch { return false; }
}

// --- audit chain and disclosure ---------------------------------------------------------------------------------
function auditHash(prevHash, e) {
  const canon = cat(utf8("clearline-audit-event-v1"), field(String(e.orgId).toLowerCase()), field(String(e.chainIndex)), field(String(e.seq)), field(e.engineId),
    field(e.source), field(e.actorUserId), field(e.action), field(e.entityType), field(e.entityId), field(e.summary), field(e.at), field(e.chainedAt), field(e.detailsText));
  return hex(sha256(unhex(prevHash), canon));
}
const commitment = (kind, id, salt, text) => hex(sha256(utf8("clearline-disclosure-v1"), field(kind), field(id), field(salt), field(text)));

// --- ZIP (STORE only, as Clearline writes it) -------------------------------------------------------------------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function readZip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = new Map();
  let p = 0;
  while (p + 30 <= bytes.length && v.getUint32(p, true) === 0x04034b50) {
    if (v.getUint16(p + 8, true) !== 0) throw new Error("compressed entries are not supported (a Clearline pack is not compressed)");
    const size = v.getUint32(p + 18, true), n = v.getUint16(p + 26, true), x = v.getUint16(p + 28, true);
    const name = Buffer.from(bytes.subarray(p + 30, p + 30 + n)).toString("utf8");
    const data = bytes.slice(p + 30 + n + x, p + 30 + n + x + size);
    if (crc32(data) !== v.getUint32(p + 14, true)) throw new Error(`bad CRC for ${name}`);
    out.set(name, data);
    p += 30 + n + x + size;
  }
  return out;
}

// --- signatures (dispatch on the algorithm id: crypto-agility) ---------------------------------------------------
const VERIFIERS = { "ed25519-v1": (keyObj, msg, sig) => edVerify(null, msg, keyObj, sig) };
function makeCheckSig(key) {
  return (label, sig, message) => {
    if (!sig || typeof sig !== "object") return { c: { label, ok: false, detail: "no signature block" }, unsigned: false };
    if (sig.status === "UNSIGNED") return { c: { label, ok: true, detail: `UNSIGNED: ${sig.reason}` }, unsigned: true };
    if (sig.status !== "signed") return { c: { label, ok: false, detail: "unknown signature status" }, unsigned: false };
    if (!VERIFIERS[sig.alg]) return { c: { label, ok: null, detail: `signature algorithm ${sig.alg} not supported` }, unsigned: false };
    if (!key) return { c: { label, ok: null, detail: `signed with ${sig.keyId}; not checked (give --public-key)` }, unsigned: false };
    if (sig.keyId !== key.keyId) return { c: { label, ok: false, detail: `signed with ${sig.keyId}, not with the given key ${key.keyId}` }, unsigned: false };
    let ok = false;
    try { ok = VERIFIERS[sig.alg](key.obj, message, Buffer.from(sig.value, "base64")); } catch { ok = false; }
    return { c: { label, ok, detail: ok ? `${sig.alg}, key ${sig.keyId}` : "signature does not match" }, unsigned: false };
  };
}

function checkRoots(roots, checkSig, checks, organisation) {
  const out = new Map(); let unsigned = false;
  for (const s of roots) {
    let r = null;
    try { r = JSON.parse(s.statement); } catch { /* below */ }
    if (!r || r.type !== "clearline.daily-root") { checks.push({ label: "Daily root statement", ok: false, detail: "not a Clearline daily root statement" }); continue; }
    const label = `Daily root ${r.day} (${r.leafCount} leaves)`;
    if (organisation && r.organisation !== organisation) checks.push({ label, ok: false, detail: "root belongs to another organisation" });
    if (r.treeAlg !== "merkle-sha256-rfc6962-v1" || r.leafAlg !== "clearline-leaf-v1") checks.push({ label, ok: null, detail: `tree ${r.treeAlg} / leaf ${r.leafAlg} not supported` });
    const x = checkSig(`${label}: signature`, s.signature, utf8(s.statement));
    checks.push(x.c); unsigned ||= x.unsigned;
    out.set(`${r.day}|${r.leafCount}`, r);
  }
  return { roots: out, unsigned };
}
function inclusion(label, leaf, rec, roots) {
  const root = roots.get(`${rec.day}|${rec.treeSize}`);
  if (!root) return { label, ok: false, detail: `no signed root for ${rec.day} with ${rec.treeSize} leaves` };
  if (!Array.isArray(rec.proof)) return { label, ok: false, detail: "malformed proof" };
  return included(leaf, rec, root.root) ? { label, ok: true, detail: `leaf ${rec.leafIndex + 1} of ${rec.treeSize} in the root of ${rec.day}` } : { label, ok: false, detail: "inclusion proof does not lead to the signed root" };
}

function verifyPack(files, checkSig) {
  const checks = []; let unsigned = false;
  const json = (n) => { try { return JSON.parse(Buffer.from(files.get(n)).toString("utf8")); } catch { return null; } };
  const manifest = files.has("manifest.json") ? json("manifest.json") : null;
  if (!manifest || !Array.isArray(manifest.files)) return { status: "failed", checks: [{ label: "manifest.json", ok: false, detail: "missing or not a manifest" }] };
  for (const f of manifest.files) {
    const alg = f.sha256Alg ?? manifest.hashAlg ?? "sha256-v1";
    if (alg !== "sha256-v1") { checks.push({ label: `File ${f.name}`, ok: null, detail: `hash algorithm ${alg} not supported` }); continue; }
    const b = files.get(f.name);
    checks.push(!b ? { label: `File ${f.name}`, ok: false, detail: "listed but missing" } : hex(sha256(b)) === f.sha256 ? { label: `File ${f.name}`, ok: true, detail: `SHA-256 ${f.sha256.slice(0, 16)}…` } : { label: `File ${f.name}`, ok: false, detail: "SHA-256 differs from the manifest (the file was changed)" });
  }
  const listed = new Set(manifest.files.map((f) => f.name));
  for (const n of files.keys()) if (n !== "manifest.json" && n !== "signature.json" && !listed.has(n)) checks.push({ label: `File ${n}`, ok: false, detail: "in the archive but not in the manifest" });
  const sigFile = files.has("signature.json") ? json("signature.json") : null;
  if (!sigFile) checks.push({ label: "Pack signature", ok: false, detail: "signature.json missing or unreadable" });
  else {
    if (sigFile.signedFile !== "manifest.json" || sigFile.sha256 !== hex(sha256(files.get("manifest.json")))) checks.push({ label: "Pack signature", ok: false, detail: "signature.json does not name this manifest" });
    const x = checkSig("Pack signature (manifest.json)", sigFile.signature, files.get("manifest.json"));
    checks.push(x.c); unsigned ||= x.unsigned;
  }
  const integ = files.has("integrity.json") ? json("integrity.json") : null;
  if (!integ || integ.type !== "clearline.pack-integrity") checks.push({ label: "integrity.json", ok: false, detail: "missing or not a Clearline integrity file" });
  else {
    if (!listed.has("integrity.json")) checks.push({ label: "integrity.json", ok: false, detail: "not covered by the manifest" });
    const r = checkRoots(integ.roots ?? [], checkSig, checks, integ.organisation); unsigned ||= r.unsigned;
    for (const rec of integ.records ?? []) {
      const label = rec.kind === "audit" ? `Audit event #${rec.ref}` : rec.kind === "file" ? `Imported file ${rec.file?.name ?? rec.ref}` : `${rec.kind} ${rec.ref}`;
      if (rec.kind === "audit") {
        const c = rec.chain;
        if (!c) { checks.push({ label, ok: false, detail: "no event content" }); continue; }
        if (c.hashAlg !== "audit-chain-sha256-v1") { checks.push({ label, ok: null, detail: `chain algorithm ${c.hashAlg} not supported` }); continue; }
        let h = null; try { h = auditHash(c.prevHash, c.event); } catch { /* malformed */ }
        if (h !== rec.value || String(c.event.chainIndex) !== rec.ref) { checks.push({ label, ok: false, detail: "the event's content does not match its chain hash" }); continue; }
      }
      checks.push(inclusion(label, { kind: rec.kind, ref: rec.ref, value: rec.value }, rec, r.roots));
    }
  }
  return { status: status(checks, unsigned), checks };
}

function verifyProof(p, checkSig) {
  const checks = [];
  if (!p || p.type !== "clearline.record-proof") return { status: "failed", checks: [{ label: "Proof", ok: false, detail: "not a Clearline record proof" }] };
  if (p.hashAlg !== "disclosure-sha256-v1") checks.push({ label: "Commitment", ok: null, detail: `algorithm ${p.hashAlg} not supported` });
  else {
    let c = null; try { c = commitment(p.record.kind, p.leaf?.ref, p.salt, p.record.text); } catch { /* malformed */ }
    checks.push(c === p.commitment && p.leaf?.value === p.commitment && p.leaf?.kind === "disclosure" ? { label: "Record and salt give the committed hash", ok: true } : { label: "Record and salt give the committed hash", ok: false, detail: "the record (or salt) was changed after it was committed" });
  }
  const r = checkRoots([p.root], checkSig, checks, p.organisation);
  checks.push(inclusion("Commitment is in the signed daily root", p.leaf, p, r.roots));
  return { status: status(checks, r.unsigned), checks };
}

function status(checks, unsigned) {
  if (checks.some((c) => c.ok === false)) return "failed";
  if (checks.some((c) => c.ok === null)) return "unsupported";
  return unsigned ? "unsigned" : "verified";
}

export function verifyFile(bytes, publicKeyPem) {
  let key = null;
  if (publicKeyPem) {
    const obj = createPublicKey({ key: publicKeyPem, format: "pem" });
    if (obj.asymmetricKeyType !== "ed25519") throw new Error("the public key is not an Ed25519 key");
    const der = obj.export({ format: "der", type: "spki" });
    key = { obj, keyId: `ed25519:${createHash("sha256").update(der).digest("hex").slice(0, 32)}` };
  }
  const checkSig = makeCheckSig(key);
  const isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (isZip) {
    let files;
    try { files = readZip(bytes); } catch (e) { return { kind: "pack", status: "failed", checks: [{ label: "Archive", ok: false, detail: e.message }], keyId: key?.keyId ?? null }; }
    return { kind: "pack", ...verifyPack(files, checkSig), keyId: key?.keyId ?? null };
  }
  let p = null;
  try { p = JSON.parse(Buffer.from(bytes).toString("utf8")); } catch { /* below */ }
  if (p?.type === "clearline.record-proof") return { kind: "proof", ...verifyProof(p, checkSig), keyId: key?.keyId ?? null };
  return { kind: "unknown", status: "failed", checks: [{ label: "File", ok: false, detail: "neither a Clearline pack (ZIP) nor a record proof (JSON)" }], keyId: key?.keyId ?? null };
}

function main(argv) {
  const args = argv.slice(2);
  const file = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--public-key");
  const k = args.indexOf("--public-key");
  if (!file || (k >= 0 && !args[k + 1])) {
    console.error("usage: node scripts/verify-pack.mjs <pack.zip | proof.json> --public-key <clearline-public-key.pem> [--json]");
    return 2;
  }
  const r = verifyFile(new Uint8Array(readFileSync(file)), k >= 0 ? readFileSync(args[k + 1], "utf8") : null);
  if (args.includes("--json")) console.log(JSON.stringify(r, null, 2));
  else {
    for (const c of r.checks) console.log(`${c.ok === true ? "PASS" : c.ok === false ? "FAIL" : "SKIP"}  ${c.label}${c.detail ? `: ${c.detail}` : ""}`);
    console.log("");
    console.log(r.status === "verified" ? `VERIFIED (${r.kind}, key ${r.keyId})` : r.status === "unsigned" ? "UNSIGNED: hashes and proofs are consistent, but nobody signed this, so nobody vouches for it."
      : r.status === "unsupported" ? (k < 0 ? "NOT VERIFIED: no --public-key given, so the signatures were not checked." : "NOT FULLY VERIFIED: an algorithm id this script does not support.") : "FAILED: see the FAIL lines above.");
  }
  return r.status === "verified" ? 0 : r.status === "failed" ? 1 : 2;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("verify-pack.mjs")) process.exitCode = main(process.argv);
