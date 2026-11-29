# Anchoring the daily Merkle root (design only: disabled, never sends a transaction)

**Status: design. There is no anchoring code that can run.** Clearline never sends a blockchain transaction, on
mainnet or on any testnet, and holds no key that could. This page records how anchoring *could* work if the founder
decides it is worth it, so that the daily roots built now (drizzle/0093, `src/server/integrity/roots.ts`) are ready
for it.

## Why anchor

Today a daily root is trustworthy because Clearline signs it (Ed25519, `CLEARLINE_PACK_SIGNING_KEY`). A signature
proves *who* vouches for the root, not *when*: Clearline could, in principle, sign a different root for a past day
later. Publishing the root somewhere public and append-only, at the time, removes that: anyone could later check that
the root existed by a certain date, independently of Clearline and of the signing key (which also helps if Ed25519 is
ever weakened, docs/CRYPTO_AGILITY.md).

## Options (no decision made)

1. **A public timestamping service (RFC 3161)**: send the root's hash, receive a signed timestamp token. No chain, no
   wallet, no fees in tokens. Simplest; trust moves to the timestamp authority.
2. **OpenTimestamps-style aggregation into Bitcoin**: an aggregator commits many hashes in one transaction run by a
   third party; Clearline only submits a hash and keeps the proof. Clearline would still send no transaction.
3. **Clearline writing to a public chain itself** (a data transaction or a contract event carrying the root). This
   needs a funded key and sends transactions, which is out of scope for a read-only product and is **not** proposed.

Options 1 and 2 keep Clearline read-only. In all of them only the root (32 bytes per organisation-day, or one root over
all organisations' roots) leaves Clearline: never a record, an amount or a name.

## What is in the code (and why it cannot send anything)

Nothing that talks to a chain or a timestamp service exists. If the founder approves option 1 or 2, the design is:

- a flag `CLEARLINE_ANCHORING` that defaults to **off**; with it off (the default, and the only value any environment
  has today) nothing is computed or sent;
- a function that takes the day's sealed roots (`daily_merkle_roots`, `computed_by = 'job'`), builds one tree over them
  and returns the hash that *would* be submitted, for review: a dry run with no network call;
- a separate table for anchor receipts (the submitted hash, the service, the receipt/proof), referenced from packs so
  `verify-pack.mjs` can check them offline;
- no RPC endpoint, no wallet, no private key and no transaction-building code in the repository, ever, for option 3.

## Open questions for the founder

- Is the signature alone enough for the pilots' auditors? (So far nobody has asked for more.)
- Which timestamp authority would the banks accept?
- One anchor per organisation per day, or one per day over all organisations (cheaper; reveals only that Clearline had
  N organisation-days)?
