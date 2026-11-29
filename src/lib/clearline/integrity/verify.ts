/**
 * Verifying a Clearline pack (a ZIP: manifest.json, signature.json, integrity.json and the pack's files) or a record
 * proof (one JSON file, ledger-grade part 5) WITHOUT any account or database: only the files and the published
 * Clearline public key(s). The same checks run on the public Verify page (src/app/verify) and, ported to plain
 * JavaScript, in the auditor's offline script (scripts/verify-pack.mjs); tests keep the two in agreement.
 *
 * Result status:
 *   verified     every hash, proof and signature checks out against a trusted key
 *   unsigned     every hash and proof is consistent, but the pack (or a root) says UNSIGNED: nobody vouches for it
 *   unsupported  an algorithm id this verifier does not know (crypto-agility: never "valid", never "tampered")
 *   failed       something does not match: a file, an event, a proof, a root or a signature
 */
import { readStoreZip } from "../exports/zip";
import { verifyLeafInclusionHex, type Leaf } from "../merkle";
import { AUDIT_CHAIN_ALG, DISCLOSURE_ALG, HASH_ALG, LEAF_ALG, TREE_ALG, checkSignature, knownAlg, type SignatureVerifier, type TrustedKey } from "./algorithms";
import { auditEventHash, type CanonicalAuditEvent } from "./audit-chain";
import { fromBase64, sha256HexOf, utf8 } from "./bytes";
import { disclosureCommitment, type RootStatement, type Signature, type SignedStatement } from "./statements";

export type CheckOutcome = true | false | null;
export interface Check { label: string; ok: CheckOutcome; detail?: string }
export type VerifyStatus = "verified" | "unsigned" | "unsupported" | "failed";
export interface VerifyResult { kind: "pack" | "proof" | "unknown"; status: VerifyStatus; checks: Check[]; summary: string; organisation?: string; keyIds: string[] }

export interface VerifyOptions { keys: readonly TrustedKey[]; verifiers: Partial<Record<string, SignatureVerifier>> }

export interface IntegrityRecord {
  kind: string; ref: string; value: string; day: string; leafIndex: number; treeSize: number; proof: string[];
  chain?: { prevHash: string; hashAlg: string; event: CanonicalAuditEvent };
  file?: { name?: string; fileType?: string };
}
export interface PackIntegrity { type: "clearline.pack-integrity"; v: 1; organisation: string; generatedAt: string; roots: (SignedStatement & { day: string })[]; records: IntegrityRecord[] }
export interface PackSignatureFile { type: "clearline.pack-signature"; v: 1; signedFile: string; sha256: string; hashAlg: string; signature: Signature }
export interface RecordProof {
  type: "clearline.record-proof"; v: 1; organisation: string; note: string;
  record: { kind: string; id: string; text: string }; salt: string; commitment: string; hashAlg: string;
  leaf: Leaf; day: string; leafIndex: number; treeSize: number; proof: string[]; root: SignedStatement;
}

function status(checks: Check[], unsigned: boolean): VerifyStatus {
  if (checks.some((c) => c.ok === false)) return "failed";
  if (checks.some((c) => c.ok === null)) return "unsupported";
  return unsigned ? "unsigned" : "verified";
}

function checkSig(label: string, sig: Signature | undefined, message: Uint8Array, o: VerifyOptions, keyIds: Set<string>): { check: Check; unsigned: boolean } {
  if (!sig || typeof sig !== "object") return { check: { label, ok: false, detail: "no signature block" }, unsigned: false };
  if (sig.status === "UNSIGNED") return { check: { label, ok: true, detail: `UNSIGNED: ${sig.reason}` }, unsigned: true };
  if (sig.status !== "signed") return { check: { label, ok: false, detail: "unknown signature status" }, unsigned: false };
  keyIds.add(sig.keyId);
  let raw: Uint8Array;
  try { raw = fromBase64(sig.value); } catch { return { check: { label, ok: false, detail: "signature is not base64" }, unsigned: false }; }
  const r = checkSignature(sig.alg, sig.keyId, message, raw, o.keys, o.verifiers);
  if (r === "valid") return { check: { label, ok: true, detail: `${sig.alg}, key ${sig.keyId}` }, unsigned: false };
  if (r === "unsupported_alg") return { check: { label, ok: null, detail: `signature algorithm ${sig.alg} is not supported by this verifier` }, unsigned: false };
  if (r === "unknown_key") return { check: { label, ok: false, detail: `signed with key ${sig.keyId}, which is not the published Clearline key given to this verifier` }, unsigned: false };
  return { check: { label, ok: false, detail: "signature does not match" }, unsigned: false };
}

function parseRoot(s: SignedStatement): RootStatement | null {
  try { const r = JSON.parse(s.statement) as RootStatement; return r && r.type === "clearline.daily-root" ? r : null; } catch { return null; }
}

/** Check signed daily roots; returns the parsed statements keyed by "day|leafCount". */
function checkRoots(roots: readonly (SignedStatement & { day?: string })[], o: VerifyOptions, checks: Check[], keyIds: Set<string>, organisation: string | undefined) {
  const out = new Map<string, RootStatement>();
  let unsigned = false;
  for (const s of roots) {
    const r = parseRoot(s);
    if (!r) { checks.push({ label: "Daily root statement", ok: false, detail: "not a Clearline daily root statement" }); continue; }
    const label = `Daily root ${r.day} (${r.leafCount} leaves)`;
    if (organisation && r.organisation !== organisation) checks.push({ label, ok: false, detail: "root belongs to another organisation" });
    if (!knownAlg([TREE_ALG], r.treeAlg) || !knownAlg([LEAF_ALG], r.leafAlg)) checks.push({ label, ok: null, detail: `tree ${r.treeAlg} / leaf ${r.leafAlg} not supported` });
    const sig = checkSig(`${label}: signature`, s.signature, utf8(s.statement), o, keyIds);
    checks.push(sig.check);
    unsigned ||= sig.unsigned;
    out.set(`${r.day}|${r.leafCount}`, r);
  }
  return { roots: out, unsigned };
}

function checkInclusion(label: string, leaf: Leaf, rec: { day: string; leafIndex: number; treeSize: number; proof: string[] }, roots: Map<string, RootStatement>): Check {
  const root = roots.get(`${rec.day}|${rec.treeSize}`);
  if (!root) return { label, ok: false, detail: `no signed root for ${rec.day} with ${rec.treeSize} leaves in the pack` };
  if (!Array.isArray(rec.proof) || !rec.proof.every((p) => typeof p === "string")) return { label, ok: false, detail: "malformed proof" };
  return verifyLeafInclusionHex(leaf, rec.leafIndex, rec.treeSize, rec.proof, root.root)
    ? { label, ok: true, detail: `leaf ${rec.leafIndex + 1} of ${rec.treeSize} in the root of ${rec.day}` }
    : { label, ok: false, detail: "inclusion proof does not lead to the signed root" };
}

export function verifyPackFiles(files: Map<string, Uint8Array>, o: VerifyOptions): VerifyResult {
  const checks: Check[] = [];
  const keyIds = new Set<string>();
  const text = (n: string) => new TextDecoder().decode(files.get(n));
  const json = <T>(n: string): T | null => { try { return JSON.parse(text(n)) as T; } catch { return null; } };
  if (!files.has("manifest.json")) return { kind: "pack", status: "failed", checks: [{ label: "manifest.json", ok: false, detail: "missing" }], summary: "Not a Clearline pack: no manifest.json.", keyIds: [] };
  const manifest = json<{ files?: { name: string; sha256: string; sha256Alg?: string }[]; organisation?: string; hashAlg?: string }>("manifest.json");
  if (!manifest || !Array.isArray(manifest.files)) return { kind: "pack", status: "failed", checks: [{ label: "manifest.json", ok: false, detail: "not a manifest" }], summary: "The manifest could not be read.", keyIds: [] };

  // 1. every file listed with its hash, and nothing unlisted
  for (const f of manifest.files) {
    const alg = f.sha256Alg ?? manifest.hashAlg ?? HASH_ALG;
    if (!knownAlg([HASH_ALG], alg)) { checks.push({ label: `File ${f.name}`, ok: null, detail: `hash algorithm ${alg} not supported` }); continue; }
    const b = files.get(f.name);
    checks.push(!b ? { label: `File ${f.name}`, ok: false, detail: "listed in the manifest but missing" }
      : sha256HexOf(b) === f.sha256 ? { label: `File ${f.name}`, ok: true, detail: `SHA-256 ${f.sha256.slice(0, 16)}…` } : { label: `File ${f.name}`, ok: false, detail: "SHA-256 differs from the manifest (the file was changed)" });
  }
  const listed = new Set(manifest.files.map((f) => f.name));
  for (const n of files.keys()) if (n !== "manifest.json" && n !== "signature.json" && !listed.has(n)) checks.push({ label: `File ${n}`, ok: false, detail: "in the archive but not in the manifest" });

  // 2. the pack signature over manifest.json
  let unsigned = false;
  const sigFile = files.has("signature.json") ? json<PackSignatureFile>("signature.json") : null;
  if (!sigFile) checks.push({ label: "Pack signature", ok: false, detail: "signature.json missing or unreadable" });
  else {
    if (sigFile.signedFile !== "manifest.json" || sigFile.sha256 !== sha256HexOf(files.get("manifest.json")!)) checks.push({ label: "Pack signature", ok: false, detail: "signature.json does not name this manifest" });
    const s = checkSig("Pack signature (manifest.json)", sigFile.signature, files.get("manifest.json")!, o, keyIds);
    checks.push(s.check);
    unsigned ||= s.unsigned;
  }

  // 3. integrity.json: roots, then every record's own hash and inclusion proof
  const integ = files.has("integrity.json") ? json<PackIntegrity>("integrity.json") : null;
  if (!integ || integ.type !== "clearline.pack-integrity") checks.push({ label: "integrity.json", ok: false, detail: "missing or not a Clearline integrity file" });
  else {
    if (!listed.has("integrity.json")) checks.push({ label: "integrity.json", ok: false, detail: "not covered by the manifest" });
    const r = checkRoots(integ.roots ?? [], o, checks, keyIds, integ.organisation);
    unsigned ||= r.unsigned;
    for (const rec of integ.records ?? []) {
      const label = rec.kind === "audit" ? `Audit event #${rec.ref}` : rec.kind === "file" ? `Imported file ${rec.file?.name ?? rec.ref}` : `${rec.kind} ${rec.ref}`;
      if (rec.kind === "audit") {
        const c = rec.chain;
        if (!c) { checks.push({ label, ok: false, detail: "no event content" }); continue; }
        if (!knownAlg([AUDIT_CHAIN_ALG], c.hashAlg)) { checks.push({ label, ok: null, detail: `chain algorithm ${c.hashAlg} not supported` }); continue; }
        let h: string | null = null;
        try { h = auditEventHash(c.prevHash, c.event, c.hashAlg); } catch { /* malformed */ }
        if (h !== rec.value || String(c.event.chainIndex) !== rec.ref) { checks.push({ label, ok: false, detail: "the event's content does not match its chain hash" }); continue; }
      }
      checks.push(checkInclusion(label, { kind: rec.kind, ref: rec.ref, value: rec.value }, rec, r.roots));
    }
  }
  const st = status(checks, unsigned);
  const nRec = integ?.records?.length ?? 0;
  return { kind: "pack", status: st, checks, organisation: integ?.organisation ?? manifest.organisation, keyIds: [...keyIds],
    summary: st === "verified" ? `Verified: ${manifest.files.length} files, ${nRec} records with inclusion proofs, signatures valid.`
      : st === "unsigned" ? `UNSIGNED: the ${manifest.files.length} files and ${nRec} proofs are consistent, but the pack is not signed, so nobody vouches for it.`
        : st === "unsupported" ? "Some algorithm ids are not supported by this verifier; nothing was found wrong with what it could check."
          : `Failed: ${checks.filter((c) => c.ok === false).length} check(s) did not pass.` };
}

export function verifyRecordProof(p: RecordProof, o: VerifyOptions): VerifyResult {
  const checks: Check[] = [];
  const keyIds = new Set<string>();
  if (!p || p.type !== "clearline.record-proof") return { kind: "proof", status: "failed", checks: [{ label: "Proof", ok: false, detail: "not a Clearline record proof" }], summary: "Not a Clearline record proof.", keyIds: [] };
  if (!knownAlg([DISCLOSURE_ALG], p.hashAlg)) checks.push({ label: "Commitment", ok: null, detail: `algorithm ${p.hashAlg} not supported` });
  else {
    let c: string | null = null;
    try { c = disclosureCommitment(p.record.kind, p.record.id, p.salt, p.record.text, p.hashAlg); } catch { /* malformed */ }
    checks.push(c === p.commitment && p.leaf?.value === p.commitment && p.leaf?.kind === "disclosure"
      ? { label: "Record and salt give the committed hash", ok: true, detail: `commitment ${p.commitment.slice(0, 16)}…` }
      : { label: "Record and salt give the committed hash", ok: false, detail: "the record (or salt) was changed after it was committed" });
  }
  const r = checkRoots([p.root], o, checks, keyIds, p.organisation);
  checks.push(checkInclusion("Commitment is in the signed daily root", p.leaf, p, r.roots));
  const st = status(checks, r.unsigned);
  return { kind: "proof", status: st, checks, organisation: p.organisation, keyIds: [...keyIds],
    summary: st === "verified" ? `Verified: this ${p.record.kind} record (${p.record.id}) is exactly what Clearline committed to on ${p.day}, in a signed daily root.`
      : st === "unsigned" ? "UNSIGNED: the record matches its commitment and the root, but the root is not signed, so nobody vouches for it."
        : st === "unsupported" ? "Some algorithm ids are not supported by this verifier." : `Failed: ${checks.filter((c) => c.ok === false).length} check(s) did not pass.` };
}

/** A ZIP pack or a JSON proof, by its first bytes. */
export function verifyBytes(bytes: Uint8Array, o: VerifyOptions): VerifyResult {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    let files: Map<string, Uint8Array>;
    try { files = readStoreZip(bytes); } catch (e) { return { kind: "pack", status: "failed", checks: [{ label: "Archive", ok: false, detail: (e as Error).message }], summary: "The archive could not be read.", keyIds: [] }; }
    return verifyPackFiles(files, o);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { return { kind: "unknown", status: "failed", checks: [{ label: "File", ok: false, detail: "neither a ZIP pack nor a JSON proof" }], summary: "This is not a Clearline pack or proof.", keyIds: [] }; }
  if ((parsed as { type?: string })?.type === "clearline.record-proof") return verifyRecordProof(parsed as RecordProof, o);
  return { kind: "unknown", status: "failed", checks: [{ label: "File", ok: false, detail: "JSON, but not a Clearline record proof" }], summary: "This is not a Clearline pack or proof.", keyIds: [] };
}
