# v1/ledger-grade: plan

Branch from v1/integrated b89ce89. Clearline stays a read-only reconciliation layer: it never holds, moves or releases
money, runs no contract that holds funds and makes no compliance decision. It reads existing chains and standard files;
it does not become a blockchain or a consortium network.

| Part | What | Migration slot |
|---|---|---|
| 1 | ISO 20022 camt.053/054, SWIFT MT940/MT942: automatic mapping, remittance + end-to-end ids for reference-first matching | 0089 |
| 2 | Per-chain finality (seen → confirmed (n) → final), reorg reopen, two-source chain reads | 0090 |
| 3 | Single-use evidence (UTXO-style): one payment, or an exact named split | 0091 |
| 4 | Hash-chained audit log, daily Merkle root, signed (Ed25519) packs, Verify page, offline verifier, signed approvals; anchoring = design only | 0092 |
| 5 | Selective disclosure: salted hash + Merkle inclusion proof against the signed daily root | 0093 |
| 6 | Trade finance module (flag, off by default): trade cases, L/C terms (manual / MT700), documents, cross-check findings, examiner decisions | 0094 |
| 7 | Crypto-agility: algorithm id + version on every hash and signature; docs/CRYPTO_AGILITY.md | (with 4) |
| 8 | docs/BLOCKCHAIN_DESIGN_CHOICES.md | — |

All migrations are additive. Evidence levels, matching thresholds and accounting rules are unchanged.
