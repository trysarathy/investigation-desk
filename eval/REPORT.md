# Clearline customer test — report

*Tester: Claude, playing a crypto payments engineer and the Head of Payment Ops/Finance at a fictional Singapore gateway ("Harbourline Pay"). 9 December 2026. Local build of `v1/integrated` on a throwaway database; synthetic data only; no hosted database touched; nothing pushed to `main`.*

Labels: [VERIFIED] measured in this run · [ASSUMPTION] reasoned estimate · [GUESS] opinion.

## Executive summary

**Verdict: Yes, after these fixes.** Worth a pilot with a TRON/Ethereum-heavy gateway (Triple-A fits), on one past month of their data, once six must-fix items are done (~1 week of build).

**Why yes**
1. **0 false matches** across 1,832 payments and 19 planted edge cases. [VERIFIED] This is the number a finance buyer cares about most.
2. **95.4% matched at payment level** in 2.4 seconds. [VERIFIED]
3. **The crypto-specific checks are genuinely good**: address poisoning 6/6, counterfeit token 5/5, "provider says paid but nothing on-chain" 5/5, wrong decimals 6/6, finality at cut-off 5/5 — each with a plain-English reason and a next step. [VERIFIED] A spreadsheet would miss most of these. [ASSUMPTION]

**Why not yet as-is**
1. **A normal export can match 0%.** With FX rates rounded to 4 decimals, 0 of 1,067 payments matched (exact `quote × rate` check). [VERIFIED]
2. **Only 38% close automatically** because one odd payment holds its whole settlement batch open (402 good payments held). [VERIFIED]
3. **Receipts with no gateway record are invisible** (0/5). [VERIFIED] Also: Polygon/Solana/EUR not supported; files of ~13,000 rows did not finish loading. [VERIFIED]

## What I did

1. Generated an independent month: 30 merchants, 2,006 payments, USDT/USDC on 4 chains, SGD/USD/EUR settlement, 60 batches, bank lines, 20 planted edge cases with an answer key (`data/`, `scripts/generate_month.py`).
2. Ran it as four roles: ops analyst (uploads, mapping, exceptions), approver (second-person bank-file confirmation with authenticator), controller (month-end, journal export), auditor (evidence packs, audit chain).
3. Scored every payment against the answer key (`scripts/score.py`, `scorecard.md`), and ran a 10× volume test.

Full numbers: **scorecard.md**. Issue drafts: **bugs.md**. Market: **competitors.md**. Pilot: **pilot-plan.md**. Screenshots: `screens*/` (no passwords or secrets in them).

## Fixes, ranked

### Must-fix before a pilot (≈1 week)
| # | Fix | Effort | Why |
|---|---|---|---|
| B-02 | Allow rounding tolerance on `quote × rate` | S | Otherwise a typical export matches 0% |
| B-03 | Partial batch tie-out (carve out the odd payment) | M | Lifts auto-close from 38% toward ~90% [ASSUMPTION] |
| B-04 | Tie bank lines by configured account, not free text | S | One formatting difference failed every batch |
| B-01 | Read status words from the whole file, not 20 rows | S | Valid rows rejected silently |
| B-05 | "Unidentified receipt" exceptions | M | The case auditors ask about first |
| B-14 | Chunked, queued bring-in with progress | M | 13,000-row files did not finish |

### Should-fix (during the pilot)
| # | Fix | Effort |
|---|---|---|
| B-08 | Explain upload order; let conflicted rows retry; let an Admin void an unused upload | M |
| B-06 | Suggest grouped allocation when one transfer pays several invoices | M |
| B-07 | Proper "duplicate" and "refund" labels | S |
| B-13 | Settlement journals (bank, fees, clearing) | M |
| B-12 | Month-end/accounting open on the latest month with data | S |
| B-11 | One upload for many merchants (route rows by a merchant column) | M |
| B-09 | Polygon first, then Solana, Base | L |
| B-10 | EUR entities | M |

### Nice-to-have
| # | Fix | Effort |
|---|---|---|
| B-15 | Readable exception IDs, auto-assign, group knock-on exceptions | S |
| B-16 | Uptime check that actually runs (external monitor or on `main`) | S |
| B-17 | Confirm the live site has the evidence-signing key set | S |

## How operations can be better

1. **Make the exception queue a to-do list, not a log.** 1,119 open, all unassigned; ~800 are batch knock-ons. Group by cause, auto-assign by reason (Treasury for poisoning, Ops for missing provider rows), show "1 cause → 47 payments held".
2. **Guided onboarding with the customer's real sample.** Ask for 10 rows of each export first, auto-detect rate precision, status words and bank account format, and show "this file will match about X%" before they load a month.
3. **Daily, not month-end.** Runs take seconds; push a daily "3 things need you today" email instead of a month-end pile.
4. **Show the upload order as a checklist** (orders → provider → settlement report → settlement lines → bank) with green ticks.
5. **Keep the two-person + authenticator rule**, but explain it on the invite email so the approver isn't surprised.

## Crypto and security review (engineer's view)

- **Chain data:** locally a recorded chain file was used; live uses providers via `CLEARLINE_CHAIN_LIVE`. Live chain accuracy was **not** tested here. [VERIFIED scope]
- **Finality:** TRON 19 and Ethereum 12 confirmations required; C13 correctly held. Reasonable defaults. [VERIFIED]
- **Token identity:** contract allowlist per network, so look-alike tokens and "USDT" on the wrong contract are rejected. [VERIFIED]
- **Decimals:** checked against the token, so a 10^12 export error is caught. [VERIFIED]
- **Address poisoning:** detected both for prefix/suffix look-alike deposit addresses and dust from look-alike senders. Best-in-class messaging. [VERIFIED]
- **Data at rest:** uploads encrypted with AES-256-GCM envelope encryption; files deleted on a retention date (90 days, e.g. 2027-03-09). [VERIFIED in code/UI]
- **Audit trail:** each audit event hash-chained to the previous; "Audit chain intact, 64 events checked". Evidence packs can be signed, but locally were marked UNSIGNED because no key was set. [VERIFIED locally]
- **Access:** two people minimum; Approver/Admin must enrol an authenticator; the uploader cannot confirm their own bank file. [VERIFIED]
- **Gaps:** no SOC 2 / ISO 27001 / pen test (the site says so honestly) [VERIFIED earlier]; read-only means no key risk, which is a strong selling point.

## How to beat the alternatives

Spreadsheets are the real competitor; Bitwave and Cryptio are enterprise subledgers with SOC reports; Request Finance reconciles its own invoices; gateways reconcile themselves (see competitors.md, with sources).

1. **Be the independent three-way check for gateways**: provider ↔ chain ↔ bank batch. Nobody above leads with exactly that.
2. **Sell the evidence pack** as "what your auditor and regulator can verify without trusting the gateway".
3. **Win on time-to-first-result**: one hour from export to answer, which the enterprise tools can't offer. This needs B-01/02/04/08.
4. **Start a SOC 2 readiness track** now (policies + a tool like Vanta/Drata later, when paid), because an MAS-licensed gateway will ask.

## Pilot plan (short)

6 weeks, free, read-only, one past month of TRON/Ethereum data in SGD/USD, then one live month. Success = 0 false matches, ≥80% of clean payments auto-closed, every unidentified receipt found, controller says the evidence pack would satisfy their auditor. Details: pilot-plan.md.

## Five lines for the boss

1. **Verdict:** Yes, worth a pilot after about a week of fixes — strongest fit is a TRON/Ethereum stablecoin gateway like Triple-A.
2. **Strengths:** zero false matches on 1,832 test payments; 95% matched in seconds; catches crypto-specific fraud (address poisoning, fake tokens, "paid but nothing on-chain") with plain-English next steps.
3. **Top fixes:** tolerate rounded FX rates (else 0% match), stop one bad payment holding its whole batch (38% → much higher auto-close), flag on-chain receipts with no gateway record.
4. **Gaps to be upfront about:** no Polygon/Solana/EUR yet, very large files need chunked loading, no SOC 2 report.
5. **Proposed pilot:** 6 weeks, free, read-only, one past month of their data then one live month; success = zero false matches, ≥80% auto-closed, faster month-end.
