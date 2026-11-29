# Crypto-agility

Clearline is read-only: it holds no keys that control funds, signs no blockchain transaction and moves no money. What
it does keep for years is **evidence**: hashes of imported files, a hash-chained audit log, signed daily Merkle roots,
signed packs, signed approval statements and disclosure commitments. This page says what a future break of today's
algorithms would put at risk, and how Clearline changes algorithms without breaking old records.

## Every hash and signature names its algorithm

Each stored hash, tree and signature records an algorithm id with a version, and every verifier (the app,
`/control/verify`, `scripts/verify-pack.mjs`) dispatches on that id (`src/lib/clearline/integrity/algorithms.ts`):

| Id | Used for | Stored in |
| --- | --- | --- |
| `sha256-v1` | file hashes, approval payload hashes, pack manifests, approval statement hashes | `uploads.content_sha256_alg`, `upload_blobs.sha256_alg`, `approval_requests.payload_sha256_alg`, `approval_decisions.payload_sha256_alg`, `approval_statements.hash_alg`, `manifest.json` (`hashAlg`, per-file `sha256Alg`) |
| `audit-chain-sha256-v1` | the audit log's hash chain (`hash = SHA-256(prev_hash ‖ canonical event)`) | `audit_events.hash_alg`, `audit_chain_legacy.hash_alg`, `audit_chain_erasures.hash_alg` |
| `merkle-sha256-rfc6962-v1`, `clearline-leaf-v1` | the daily Merkle tree and its typed leaves | `daily_merkle_roots.tree_alg`, `.leaf_alg`, each root statement |
| `disclosure-sha256-v1` | salted record commitments (shareable proofs) | `record_disclosures.hash_alg`, each proof |
| `ed25519-v1` | signatures on roots, packs and approval statements | `daily_merkle_roots.sig_alg`, `approval_statements.sig_alg`, `signature.json` |

A verifier that meets an id it does not know answers **unsupported** (never "valid", never "tampered"). Existing
columns got the id as an additive column with default `sha256-v1` (migration 0092): no row was rewritten.

## What is at risk, and what is not

- **Harvest now, decrypt later.** Anything *encrypted* today (field encryption with `CLEARLINE_KMS_KEYS`, sealed
  uploads with `CLEARLINE_UPLOAD_KEY`, TLS traffic) could be recorded now and decrypted by a future quantum computer.
  These use AES-256-GCM, which is considered quantum-resistant at that key size; the exposure is the asymmetric key
  exchange of TLS in transit, which is the hosting platform's to upgrade (hybrid ML-KEM key exchange in TLS).
- **Long-lived signatures.** Ed25519 signatures on packs and roots must stay convincing for as long as evidence is
  kept (7 years under the retention policy). A large quantum computer could forge Ed25519 signatures. That is the
  main long-term risk, and the reason for the migration path below.
- **Hashes.** SHA-256 keeps about 128-bit security against quantum search (Grover); the chain, the Merkle tree and the
  commitments are not weakened in a way that matters for evidence.
- **Not at risk: funds.** Clearline holds no wallet keys, no payment credentials and no key that can move money, so
  there is nothing to steal that would release funds.

## Migration path (for example to ML-DSA, FIPS 204)

1. Add the new id (for example `ml-dsa-65-v1`) to `SIGNATURE_ALGS` and a verifier to `VERIFIERS`
   (`src/server/integrity/signing.ts`) and to `scripts/verify-pack.mjs`, once Node's crypto (or a reviewed library)
   provides it. Nothing else changes: verification already dispatches on the stored id.
2. Configure the new signing key next to the old one and publish both public keys (`CLEARLINE_PACK_PUBLIC_KEYS`
   lists earlier keys that stay trusted for verification).
3. Sign new roots, packs and statements with the new key; during the transition sign with both (a hybrid signature
   is a second `signature` entry with its own id), so verifiers that know only one still check one.
4. Re-attest the past: compute a new signed statement over the existing daily roots (they are hashes, so no record
   needs to be re-read) with the new key. Old Ed25519 signatures remain valid evidence of when they were made, and the
   new signature protects them going forward. Anchoring a root publicly (docs/ANCHORING_DESIGN.md) is a further,
   independent time proof.
5. New hash algorithms (for example SHA-3) follow the same pattern: new id, new verifier, new records use it, old
   records keep their id.
