# Prove one payment without revealing the rest

A merchant sometimes needs to show one payment to someone outside (its bank, an auditor, the paying customer) and
prove it is exactly what Clearline recorded, without handing over its books. From any payment page, Finance, an
Approver or an Admin can download **a shareable proof** (`/api/control/merchant/proof?order=…`). Anyone can check it on
the public Verify page (`/control/verify`) or offline with `node scripts/verify-pack.mjs proof.json --public-key key.pem`.

## What the proof contains

- **The record**: the payment and its match summary only (order id, entity, invoice amount and currency, the
  engine's decision, deciding step and rule, engine version, input hash, bank evidence level, the typed differences,
  the chain transfers' hashes and amounts, the provider records' ids and status claims, which stay claims). It is the
  canonical JSON text that was committed to, byte for byte.
- **A per-record random salt** (32 random bytes, new for every proof).
- **The commitment** `SHA-256("clearline-disclosure-v1" ‖ kind ‖ disclosure id ‖ salt ‖ record text)` (each part
  length-prefixed), which is a `disclosure` leaf of the organisation's daily Merkle tree.
- **An inclusion proof** (RFC 6962 audit path) from that leaf to the day's root, and **the signed daily root**
  statement (Ed25519, Clearline key; or clearly UNSIGNED when no key is configured).

The salt and the record text are stored in `record_disclosures`, inside the merchant's organisation only (forced
row-level security: another organisation, an Auditor and the jobs login never read a salt). The daily tree itself
only ever holds hashes.

## What it reveals, and what it does not

It reveals the disclosed record (that is the point), the organisation's id, the day, and two numbers: the tree size
and the leaf's position, so a recipient learns roughly how many records (audit events, imported files, other
disclosures) the organisation had that day. It reveals nothing about any other payment, customer, file or event:
the proof's other hashes are hashes of subtrees. Because each disclosure has its own random salt, a recipient cannot
confirm a guess about another record from its leaf, and two proofs of the same payment cannot be linked by their
commitments. (Audit-event and file leaves are unsalted hashes of records the recipient never sees; they are only
exposed as interior hashes of the path, never as values.)

## This is not a zero-knowledge proof

This is **hash-based selective disclosure**: the recipient sees the disclosed record in full and checks it against a
signed commitment. It proves "Clearline recorded exactly this, on this day". It does not prove a statement *about*
hidden data ("this payment was over SGD 10,000", "every payment this month matched") without showing the data, and
the recipient must trust the Clearline signature (or an anchor, docs/ANCHORING_DESIGN.md) that the root is the real one.

Real zero-knowledge proofs (zk-SNARKs/STARKs) would be worth their cost when the recipient must learn a *property*
without the record itself, for example:

- proving to a bank that all of a month's payments reconciled within tolerance, without showing any payment;
- proving a payment's amount is inside a range or below a threshold without revealing the amount;
- proving that no sanctioned address appears among a merchant's counterparties without listing them;
- proving facts across several organisations (a provider's batch equals the sum of its merchants' payments) without
  any of them seeing the others' data.

Those need circuit design, trusted setup or large proofs, and careful review; none of today's recipients asked for
them, and Clearline makes no regulatory or compliance decision either way. The salted-commitment format leaves room
for them: a future proof kind would carry its own algorithm id (docs/CRYPTO_AGILITY.md).
