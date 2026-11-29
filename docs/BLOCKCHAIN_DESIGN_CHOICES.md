# Blockchain design choices in Clearline

*Plain-English summary for management. November 2026. Four pages.*

Clearline is a **read-only reconciliation layer** for stablecoin and cross-border payments. Payment providers and banks
sell it under their own brand. It reads public blockchains, bank statements and provider files, matches them against
what a company is owed, and explains every difference. It never holds, moves or releases money. It never runs a smart
contract that holds funds, and it makes no regulatory or compliance decision. **It flags and explains; a person decides.**

## 1. We read public chains. We do not run our own blockchain or consortium.

Between 2017 and 2023, banks built several shared blockchain networks for trade finance:

- **Marco Polo** (R3 Corda, TradeIX) called in liquidators in early 2023 when its funding ran out.
- **Contour** (Corda, owned by a group of banks) announced in October 2023 that it would shut down at the end of
  November, after its bank shareholders stopped funding it. Its assets were later bought and relaunched by another
  firm.
- **we.trade** closed in 2022.
- **eTradeConnect** (Hong Kong, 12 banks, facilitated by the HKMA, launched 2018) still exists. It linked to the
  People's Bank of China platform in 2021–22, but published figures on its broader adoption are scarce.

The lesson is about **network effects, not technology**. A consortium network is only useful when most of the
counterparties in a trade have joined it: importer, exporter, both banks, carrier and insurer. Until then, each member
pays for a network it can barely use. Governance across competing banks was slow. And every member had to change its
own systems to fit the network.

Clearline takes the opposite path:

| Consortium network | Clearline |
|---|---|
| Useful only when everyone joins | Useful to **one** company on day one |
| Its own ledger, which members must write to | **Reads** ledgers that already exist (Ethereum, Tron) and standard files (ISO 20022 camt.053/054, SWIFT MT940/942, MT700) |
| Members change their systems to fit | Fits around a company's existing bank, provider and accounting system |
| Shared governance across competitors | Each customer's data stays in its own organisation (row-level security) |

Where trust between parties matters, Clearline gives each party a **proof it can check without trusting Clearline**:
a signed pack, a hash and a Merkle proof. No one has to join a network to use it.

## 2. Course concepts we use, and where

| Concept | What it means here | Where in Clearline |
|---|---|---|
| **Finality** | A transfer counts only once it can no longer be reversed. | Each transfer shows *seen → confirmed (n) → final*. Ethereum: final means the finalized checkpoint. Tron: a solidified block. Other chains: a set confirmation depth. Only a *final* transfer can close a match as chain-verified. If a reorg removes or changes a transfer, the match reopens and an exception is raised. |
| **The oracle problem** | A blockchain can't tell you what is true off-chain, and one data provider can be wrong. | Each transfer is read from **two independent providers**. "Chain-verified (2 sources)" appears only when both agree on hash, token contract, amount, sender, receiver and block. With one provider it says "(1 source)", never more. A provider's "completed" status is a **claim, not proof**. |
| **UTXO-style single use** | In Bitcoin a coin can be spent once; double-spending is refused. | Every piece of evidence (a chain transfer, a bank line, a provider settlement line) can settle **one** payment, or be split explicitly across named payments whose amounts add up exactly. The database refuses reuse. Clearline then raises an exception such as "This bank line already settles BK-24823". |
| **Hashing and Merkle trees** | A hash fingerprints data; a Merkle root fingerprints many items at once. | The audit log is **hash-chained**: each event includes the hash of the one before it. Each day's events and imported file hashes roll up into one Merkle root per organisation. Evidence and month-end packs carry an inclusion proof for every record. |
| **Digital signatures** | Proof of who issued something, and that it hasn't changed since. | Packs, daily roots and approval statements are signed with Ed25519. An auditor can check a pack on the public *Verify* page or with an offline script, without trusting or logging in to Clearline. |
| **Privacy** | Show one fact without exposing the rest. | *Selective disclosure*: a shareable proof for a single payment uses a salted hash and a Merkle proof against the signed daily root. It reveals that payment and its match, not other customers. This is hash-based, **not** a zero-knowledge proof. |
| **Crypto-agility** | Be able to swap algorithms, for example for post-quantum ones. | Every stored hash and signature records its algorithm and version (`sha256-v1`, `ed25519-v1`). A future ML-DSA signature can be added while old records still verify. See `docs/CRYPTO_AGILITY.md`. |
| **Anchoring** (design only) | Publish a root on a public chain as a timestamp. | Designed in `docs/ANCHORING_DESIGN.md` and switched off. Clearline sends no blockchain transactions, not even on a testnet. |

The same ideas carry over to **documentary trade finance** (a feature that is off by default). A trade case
cross-checks the letter of credit against the invoice, bill of lading, insurance and other documents. Each document
version is hashed and covered by the signed daily root, so every party can prove which version was examined.

## 3. Governance and liability: who is responsible for what

| Party | Responsible for |
|---|---|
| **Customer (merchant / finance team)** | Its own decisions: approving matches, write-offs, journals and examiner decisions. Its data and who in its organisation has access. Clearline's preparer never approves their own work. |
| **Payment provider or bank (white-label partner)** | Moving the money, its own regulatory duties (licensing, KYC/AML, sanctions screening) and what its own statements say. Clearline treats those statements as claims to check. |
| **Issuing / advising bank (trade finance)** | Deciding whether a presentation complies and whether to pay. Clearline's findings are *possible discrepancies* for a human document examiner. It never declares compliance and never triggers payment. |
| **Clearline** | Reading accurately, explaining honestly, and labelling evidence for what it is: *imported* is not *bank-authenticated*, and *1 source* is not *2 sources*. Keeping each organisation's data separate. Keeping the audit trail tamper-evident and the signing key safe. Telling customers about any incident. |
| **Chain data providers** | Serving accurate chain data. Clearline reduces dependence on any one of them by reading from two and reporting disagreements. |

Clearline's liability rests on what it *says*. That is why every label is conservative and every automatic decision is
reversible by a person.

## 4. When Clearline is the wrong tool

- **You need money moved, held or released** (escrow, payouts, a smart contract that settles). Clearline is read-only.
- **You need a compliance verdict** (sanctions, AML, whether an L/C presentation complies). Clearline flags; a licensed
  person or system decides.
- **Your payments are on chains Clearline doesn't read**, or on private ledgers it can't access.
- **You have no reference data**: no invoice numbers, payment references or end-to-end IDs. Clearline is
  reference-first, and an amount alone never closes a match, so most items would stay open for a person.
- **Your volume is a handful of payments a month.** A spreadsheet is cheaper.
- **Your counterparties need one shared, legally binding record of title** (for example, transferring an electronic bill
  of lading). That is the job of an eBL registry under MLETR-style law. Clearline can record the eBL reference and hash,
  but it is not the registry.

## 5. Success measures for a pilot

Agree these up front with one pilot customer for one month-end, using anonymised or sample data until a data agreement
is signed:

1. **Time to close:** hours spent on month-end reconciliation, against the customer's previous month.
2. **Automatic match rate**, reference-first, with **zero wrong matches** on a sample a person checks.
3. **Exceptions explained:** the share of open items that have an owner, a plain-English reason and a next step
   (target 100%).
4. **Evidence quality:** the share of chain-verified matches backed by two sources and finality; zero evidence reused.
5. **Audit:** the customer's auditor verifies a signed month-end pack with the offline script, without Clearline's help.
6. **Trade finance, if enabled:** possible discrepancies found against a document examiner's own findings, and examiner
   time per presentation.
7. **Willingness to pay** at the pilot price, asked at the end of the month.
