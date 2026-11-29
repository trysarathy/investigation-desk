# Tamper-evident records

What Clearline does so that an edited, removed or back-dated record is detected, by Clearline and by anyone holding
a pack, without trusting Clearline's database.

## 1. The audit log is a hash chain (drizzle/0092)

A `BEFORE INSERT` trigger on `audit_events` (so every path: engine, server, auth, provisioning, webhooks) gives each
new event, per organisation, `chain_index` (1, 2, 3 …), `prev_hash`, `hash = SHA-256(prev_hash ‖ canonical event)`,
`hash_alg = 'audit-chain-sha256-v1'` and `chained_at`. Inserts of one organisation are serialised with
`pg_advisory_xact_lock`, and `(org_id, chain_index)` is unique, so the chain never forks. The trigger overwrites any
chain value an insert supplies.

**Canonical event bytes** (`drizzle/0092_audit_hash_chain.sql`, reproduced in
`src/lib/clearline/integrity/audit-chain.ts`; a control test compares them on every event, unicode and NULLs
included): `"clearline-audit-event-v1"` then, for org_id, chain_index, seq, engine_id, source, actor_user_id, action,
entity_type, entity_id, summary, at, chained_at, details: `0x00` for NULL, else `0x01 ‖ uint32 BE length ‖ UTF-8`.
Timestamps are UTC `YYYY-MM-DDTHH:MM:SS.ffffffZ`; details is PostgreSQL's `jsonb` text.

**Existing rows** (before 0092) are append-only and were not updated: the migration chained them once, in
`(org_id, seq)` order, into `audit_chain_legacy` (their links, with `chained_at` NULL in the canonical bytes), and the
first new event continues from the last legacy hash. Old and new events form one chain per organisation.

**Deletions on purpose** (the 7-year retention, a merchant's erasure removing rows that mention them from other
organisations) first copy the event's links into `audit_chain_erasures` (index, prev_hash, hash; no content), so the
chain still verifies. Any other missing row, edited row or row inserted with the trigger off is reported as a break,
at its index: `select * from audit_chain_verify(org_id)` in the database, `verifyAuditChain` in TypeScript.

## 2. Daily Merkle roots (drizzle/0093)

For each organisation and UTC day, `merkle_daily_leaves(org, day)` (one function: add a kind there) lists the leaves:

| kind | ref | value |
| --- | --- | --- |
| `audit` | chain_index | the event's chain hash (events by `chained_at`; legacy events by `at`) |
| `file` | upload id | the imported file's content SHA-256 (every `uploads` row) |
| `disclosure` | disclosure id | a salted record commitment (docs/SELECTIVE_DISCLOSURE.md) |
| `trade_document` | trade document version id | its content SHA-256 (`trade_documents`, part 6; added automatically once that table exists) |

ordered by (time, kind, ref). Leaf hash `SHA-256(0x00 ‖ "clearline-leaf-v1" ‖ F(kind) ‖ F(ref) ‖ F(value))`, node hash
`SHA-256(0x01 ‖ left ‖ right)`, tree as RFC 6962 (`src/lib/clearline/merkle.ts`, with inclusion proofs). Each root is
stored in `daily_merkle_roots` with its leaf count, algorithm ids, the exact canonical statement and an Ed25519
signature (or `key_id = 'unsigned'`). The worker seals every finished day (`sealPendingRoots`, jobs login,
`CLEARLINE_DAILY_ROOTS=0` turns it off); packs and proofs compute a root on demand (a snapshot of the day so far).

## 3. Signed packs

`/api/control/merchant/evidence?…&format=signed` and `/api/control/merchant/exports/month-end?…&format=signed` give a
ZIP: `manifest.json` (every file's SHA-256), the pack's files, `integrity.json` (the signed roots and, for each audit
event and imported file in the pack, its leaf, inclusion proof and, for an event, the canonical fields that give its
hash) and `signature.json` (Ed25519 over manifest.json's bytes). Without a key the pack and its roots say **UNSIGNED**
and verify only as "unsigned". The existing pack formats (zip, pdf, csv, json, xlsx) are unchanged.

## 4. Signed approval statements

Each approval decision stores `approval_statements`: who (user id, name, the session's SHA-256, when that session last
proved its second factor, TOTP or passkey), what (kind, subject, version, payload SHA-256, amount when the request has
one), the decision and reason, when, and the rule-set version; signed with the same key. The Approvals page shows it
and whether its signature checks out. The approval logic is unchanged.

## 5. Checking

- Public page `/control/verify` (no sign-in; reads no account data) and `POST /api/control/verify`.
- Published key: `GET /api/control/verify/public-key` (PEM; `?format=json` lists every trusted key with its id).
- Offline: `node scripts/verify-pack.mjs pack.zip --public-key clearline-pack-public-key.pem` (plain Node, no
  dependencies; exit 0 verified, 1 failed, 2 not fully verified).

## Keys and configuration

| Variable | Meaning |
| --- | --- |
| `CLEARLINE_PACK_SIGNING_KEY` | Ed25519 private key, PKCS#8: PEM (`\n` escapes allowed) or base64 of the DER. Unset: everything is UNSIGNED. Never logged or returned. |
| `CLEARLINE_PACK_PUBLIC_KEYS` | Optional, comma-separated base64 SPKI DER of earlier public keys still trusted after a rotation. |
| `CLEARLINE_DAILY_ROOTS` | `0` stops the worker sealing daily roots (default on). |

Key id = `ed25519:` + first 32 hex of SHA-256(SPKI DER). Generate a key once, outside the repository:
`openssl genpkey -algorithm ed25519 -out clearline-pack.pem`, then store the file's content in the secret store.
