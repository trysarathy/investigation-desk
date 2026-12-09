# Scorecard: Clearline run as a customer for one month

Tester: Claude, playing a crypto payments engineer and the Head of Payment Ops/Finance at a fictional Singapore gateway, "Harbourline Pay".
Date: 9 December 2026. Build: `v1/integrated` at the merges of 9 Dec (PRs #253–#263), run locally on a throwaway Postgres 16 database (`clearline_eval`). No hosted database was touched.

Labels: **[VERIFIED]** = measured in this run. **[ASSUMPTION]** = a reasoned estimate. **[GUESS]** = an opinion with little evidence.

## The month I generated

| Item | Count |
|---|---|
| Merchants | 30 (18 SGD, 8 USD, 4 EUR settlement) |
| Orders / provider payments | 2,006 |
| Chains in the data | Ethereum, TRON, Polygon, Solana (+ BSC as a planted wrong-network case) |
| Tokens | USDT, USDC |
| Settlement batches | 60 (one per merchant-entity per paid day) |
| Bank lines | 27 planted netting/fee events among them |
| Planted edge cases | C01–C20 (C17 bank-level), answer key in `data/answer-key.csv` |

Generator: `scripts/generate_month.py` (independent of the app). Scorer: `scripts/score.py`.

## Headline (pass 3b: TRON + Ethereum, the networks the app supports)

| Measure | Result |
|---|---|
| Payments loaded | 1,832 of 2,006 [VERIFIED] (EUR: not supported, 167; 7 provider rows rejected) |
| **Matched at payment level** | **1,747 / 1,832 = 95.4%** [VERIFIED] |
| **Closed with no human, after the batch-and-bank tie-out** | **699 / 1,832 = 38.2%** [VERIFIED] |
| **False matches** (marked fine when a person must look) | **0** [VERIFIED] |
| **Missed exceptions** (left silently open) | **11** [VERIFIED] (6 × C07, 5 × C16) |
| Batches tied to the bank | 26 of 60 [VERIFIED] |
| Edge cases handled correctly (of 19 payment-level cases) | 15 fully, 2 partly, 2 missed (see below) |

The gap between 95% and 38% is the most important number in this report. The payment matching is strong. The batch tie-out is strict and has a large blast radius: one odd payment in a batch holds every other payment in that batch open (402 good payments were held this way) [VERIFIED].

## How the number moved across passes (the onboarding story)

| Pass | What I changed (data only, never the app) | Payment level | Auto-closed | False | Missed |
|---|---|---|---|---|---|
| 1 | FX rates exported to 4 decimals, as many gateways do | 0% (1,067 × `M3.quote.invoice_mismatch`) | 0% | 0 | — |
| 2 | Full-precision rates | 93.7% | 0% (every batch untied) | 0 | 11 |
| 3a | Only TRON + Ethereum | ~95% | 0% (bank account written "…0111" vs "FHB-SG-0000111") | 0 | 11 |
| 3b | Bank account written in full; batches grouped by paid date | 95.4% | 38.2% | 0 | 11 |

[VERIFIED] A real customer would hit passes 1–3a first. Each fix took me (with the code open) 20–60 minutes to diagnose. A customer without the code would likely give up or open a support ticket at pass 1 [ASSUMPTION].

## Per edge case (pass 3b)

| Case | What it is | Expected | Result | Verdict |
|---|---|---|---|---|
| C01 | Exact payment | auto | 1,725/1,880 matched at payment level; 694 closed after tie-out | Good matching, held by batch tie-out |
| C02 | Underpaid within tolerance | auto | 7/8 matched with difference; then held | Good |
| C03 | Underpaid beyond tolerance | exception | 7/7 `underpayment_beyond_band` | ✅ |
| C04 | Overpaid | exception | 7/7 `overpayment_beyond_band` | ✅ |
| C05 | Paid after the quote expired | exception | 7/7 `after_expiry_no_requote` | ✅ |
| C06 | Two transfers for one invoice | auto | 5/6 matched at payment level | Good |
| C07 | One transfer pays several invoices | exception | 6/12 flagged; **6 second invoices left silently open** | ❌ partial |
| C08 | Duplicate payment | exception | 6/6 flagged (as late / overpaid, not as "duplicate") | ✅ but wrong label |
| C09 | Wrong network / token (BSC) | exception | 8/8 (7 rejected at upload, 1 `token_mismatch`) | ✅ |
| C10 | Counterfeit token contract | exception | 5/5 `lookalike_token` | ✅ |
| C11 | Address poisoning | exception | 6/6 `address_poisoning` | ✅ excellent |
| C12 | Dust spam next to a real payment | auto | 5/6 matched; dust raised as its own exception | ✅ |
| C13 | Not final at cut-off | exception | 5/5 `finality.pending` | ✅ |
| C14 | Refund | exception | 6/6 flagged (as overpayment, not refund) | ✅ but wrong label |
| C15 | Provider says paid, nothing on-chain | exception | 5/5 `no_chain_transfer` | ✅ excellent |
| C16 | Money on-chain, no provider record | exception | **0/5 — invisible** | ❌ |
| C18 | FX difference quote vs settlement | exception | 7/7 `invoice_mismatch` | ✅ |
| C19 | Month-end timezone cut-off | auto | 5/6 matched; grouping suggestion needs confirm | OK |
| C20 | Wrong decimals in export | exception | 6/6 `received_mismatch` | ✅ |
| C17 | Bank line nets two batches / deducts a fee | exception | 27/27 caught as `batch.not_tied` | ✅ caught, but message is generic |

## Accounting accuracy (controller view)

- November journal export for ENT-SGD: **1,327 proposals, 2,668 lines, 0 unbalanced** [VERIFIED by re-adding every line from the downloaded CSV, `results/journal-ENT-SGD-2026-11.csv`].
- Entries: Dr Provider clearing SGD 5,355,247.54 / Cr Accounts receivable 5,334,504.92 / Cr Customer overpayments 20,742.62 [VERIFIED]. Overpayments go to a liability, which is the right treatment.
- **Gap:** every proposal is a "provider confirmation". There are no settlement entries (Dr Bank, Dr Fees, Cr Provider clearing) for the 26 tied batches [VERIFIED]. The controller still books cash and gateway fees by hand, so the clearing account never empties.
- All entries are marked "sandbox/demo company only; posting rules pending sign-off" [VERIFIED]. Honest, but a pilot customer cannot post them for real yet.
- Month-end page defaults to the current month (December) even when all data is November [VERIFIED]; you must switch the month to see anything.

## Speed

| Step | 2,000-payment month | 10× month (13,167 SGD payments) |
|---|---|---|
| Sign up + invite 2 colleagues (accepted) | 15–16 s | 16 s |
| Upload + validate a file | ~2 s per file (1,300 rows) | orders 13,167 rows: confirmed and brought in within ~16 s of upload |
| Bring provider export into reconciliation | 1–2 s | **did not finish in 5 minutes** (see note) |
| Reconciliation run | SGD 2.4 s, USD 0.85 s | not reached (see note) |
| Page loads (home, exceptions, batches, month-end, accounting, evidence) | 0.7–1.9 s each with 1,800 payments | — |

10× note [VERIFIED]: the 13,179-row provider export and the 13,124-row settlement file validated fine but "Bring into reconciliation" did not complete within a 5-minute wait, and nothing was written. Orders (13,167 rows) and the bank file went in quickly. A second attempt, run with no other load on the server, was still not finished when this report was committed (server CPU near idle, no rows written). See bug B-14. The 10× reconciliation run therefore could not be timed.

## Time to resolve, compared with a spreadsheet [ASSUMPTION]

| Task | Spreadsheet (VLOOKUP + block explorer) | Clearline, as measured here |
|---|---|---|
| Match 1,800 payments to orders | ~1–2 days for one analyst (lookups + spot checks) | 2.4 s run, after ~30 min of uploads/mapping |
| Find address poisoning, counterfeit tokens, wrong decimals | Usually missed | Caught 100% with a plain-English reason and next step |
| Tie 60 batches to the bank | ~half a day | Automatic, but one stray payment holds the whole batch |
| Work the exception queue | — | 1,119 open exceptions, all "Unassigned"; ~800 are batch knock-ons, not real problems |

The work Clearline removes is real. The exception queue is currently too noisy to be the ops team's daily list without the "one bad payment holds the batch" fix.
