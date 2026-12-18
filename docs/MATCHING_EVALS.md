# Matching evaluations

Owner: matching-engine-engineer. Updated after every change to matching, with the date, code sha and
n beside every number. Rules: `team/knowledge/matching-engine-engineer/metrics.md`.

**Baseline: 2026-11-01 SGT, `main` 0c7d9f1. No matching code has been changed by this role yet.**

## 1. Summary
| Question | Answer today |
|---|---|
| Is invoice-to-payment matching measured on labelled real data? | **No.** There is no labelled invoice-matching set. False-match rate, recall on exact cases and abstain rate by case type are **not measured**. |
| What is measured on real data? | **Deposit diagnosis** (which D-code a transaction gets), on real transfers with a **fictional sample company's** deposit addresses and ledger. That is a different task from invoice matching. |
| Can I say "matching accuracy"? | No. |
| Is there a synthetic benchmark with ground truth? | **Yes, synthetic only** (§8): 1,960 fictional orders, 0 false matches, 0 false auto-closes. It proves the engine follows its documented rules; it says nothing about real-world accuracy. |

## 2. What is measured: deposit diagnosis on real transfers (sample company records)
| Set | n | Result | 95% Wilson | When / how | Re-runnable offline? |
|---|---|---|---|---|---|
| Tuning (`tests/real_cases.json`), replayed by `npx vitest run` | **57** recorded (of 59; 2 are live captures) | **57/57** expected code + findings | 93.7%-100% | 2026-11-01, my run on 0c7d9f1 | yes |
| Tuning, before the 24-25 Oct fixes | 59 | 43/59 | 60.4%-82.6% | 2026-10-24, live app (`demo/results/results.md`) | no |
| Held-out (`tests/real_cases_holdout.json`) | **52** | **52/52** expected code + findings | 93.1%-100% | one run, label `holdout2`, 2026-10-25 ~00:53 SGT, live app, no keys (`demo/results/holdout-after.json`) | **no** (no recordings) |
| Held-out: false alarms on normal (credited) payments | 12 | 0/12 | 0%-24.2% (exact one-sided upper 22.1%) | same run | no |
| Held-out: wrong **and** High confidence | 52 | 0/52 | 0%-6.9% (exact one-sided upper 5.6%) | same run | no |

Intervals: [VERIFIED: computed 2026-11-01, Wilson formula as in statsmodels `proportion_confint`].
The 57/57 is the tuning set replayed (no regression), **not** an estimate of performance on new data.
The tuning set was used to find and fix the bugs behind the 16 wrong answers (43/59 → 59/59).

Caveats on the held-out 52/52:
- It measured deposit diagnosis, not invoice matching. 40 of 52 cases depend on fictional company
  records built so the expected code follows; the chain facts are independently verified.
- It has **no** look-alike/poisoning case and **no** confirmations (D02) case.
- It was run once on 2026-10-25, before two later engine commits that day (bdb3bab, 418a639); it has
  not been re-run on today's code and cannot be re-run offline.
- The number of looks is not recorded (label `holdout2`); a rule change (D17 cap) landed in the same
  commit as the held-out set. Treat it as probably, not provably, clean.
- Do not combine with the tuning set ("111/111" is not a valid figure).

Full test suite, 2026-11-01, 0c7d9f1: 21 files, 619 tests: **562 passed, 57 skipped** (network
re-recording, off by default), **0 failed** [VERIFIED: computed 2026-11-01 from the vitest JSON report].
The matching-related unit tests in it (`tests/requests.test.ts` 23, `tests/payments.test.ts` 24,
`tests/payments-review.test.ts` 20, `tests/payments-redirects.test.ts` 7) use fictional or hand-built
inputs: they check rules, they are not an evaluation.

## 3. What is NOT measured yet (invoice matching)
| Case type | What the code does today (main 0c7d9f1) | Labelled real cases | FMR | Recall (exact) | Abstain rate |
|---|---|---|---|---|---|
| exact | one open request on the address → attributed; `matched` at exact amount; marked paid automatically **only in demo** (`service.ts:36`) | 0 | not measured | not measured | not measured |
| partial | `review: "short"` | 0 | not measured | — | not measured |
| overpayment | `review: "over"` / paid twice | 0 | not measured | — | not measured |
| multiple invoices | ≥ 2 open requests on one address → ambiguous, never by amount; one transfer for several invoices not modelled | 0 | not measured | — | not measured |
| wrong token | flagged `wrong_token` / `counterfeit` | 0 (D05/D06 cases exist on the deposit path only) | not measured | — | — |
| wrong network | flagged `wrong_network` (requests are Ethereum only) | 0 | not measured | — | — |
| look-alike address | `wrong_address` only; D07b off on the request path | 0 | not measured | — | — |
| unidentified + suggestions | `suggestMatches` 40/35/15/10 points, Strong ≥ 80 / Possible ≥ 50, shown ≥ 40; a person confirms | 0 | — | — | — |

The suggestion score and its Strong/Possible/Weak cut-offs, and the three-way `similarity` weights, have
**never been measured** on labelled data. They are hand-set ranks, not probabilities.

## 4. Harness plan (playbook `team/playbooks/matching-engine-engineer.md` §1)
1. PR 1: `tests/matching/` schema, loader, scorer, held-out guard and look log. No cases.
2. PRs 2+: batches of real transfers (two independent sources each, recorded responses) with SAMPLE
   invoice books; split at intake by `sha256(group)` (25% held-out) plus time order; stratified, ≥ 5
   tuning and ≥ 5 held-out cases per case type before a row is reported; two labellers.
3. First report: per case type, tuning and held-out separately, n + Wilson 95% + zero-event bound.
4. Size needed: to show a false-match rate under 1% at 95% with zero errors needs about **300
   auto-matches** in the held-out set [VERIFIED: computed 2026-11-01, 1 − 0.05^(1/300) ≈ 0.99%].
   Until then, say the bound the n supports.

## 5. Held-out look log
| When (SGT) | Who | Set | Code sha | Reason | Result |
|---|---|---|---|---|---|
| 2026-10-25 ~00:53 | (founder session, run_cases.py `holdout2`) | deposit-diagnosis held-out, n=52 | after a7d61c4 / at 6f5f393 [ASSUMPTION: inferred from commit times] | post-fix check | 52/52 |
| earlier look(s)? | unknown | same | unknown | not recorded | not recorded |
| 2026-11-01 | matching-engine-engineer | — | 0c7d9f1 | baseline: **no held-out run made**; counts read from the stored result file only | — |

## 6. Incidents (false matches found)
None recorded.

## 7. How to quote this (for sales and content; Aashmiin approves outward use)
Aashmiin, 1 Nov 2026: the held-out deposit-diagnosis figure is **not** quoted in public or sales material, and
never as a matching or accuracy claim. Outward wording, no figure: "The checking engine is tested on recorded
real public transfers; invoice matching accuracy will be measured on 20 replayed real transfers (not yet
measured). Anything ambiguous goes to a person."

## 8. Synthetic benchmark: v3 timed run (17 Dec 2026, base `v1/integrated` 08d456b)
**Synthetic · fictional data.** Command: `npm run eval:timed-run` (script `scripts/eval/timed-run.ts`, scorer
`src/lib/clearline/synthetic/score.ts`, test `tests/clearline/synthetic/score.test.ts`).

Scope: the matching engine **in process** on the generated month (`monthWorld()`, 2 fictional entities), scored
against the generator's ground truth under `TARGET_POLICY`. It **excludes** file upload and parsing, the database
and live chain reads. It is **not** the replay set of real public transfers, which waits on founder decision F4 and
on network access to a chain data provider.

| Measure | Result | n |
|---|---|---|
| Time to first result (first entity reconciled) | 198.7 ms | 1 run, this container [ASSUMPTION: single run, not a median] |
| Engine total, both entities | 261.4 ms | 1,960 orders |
| False matches (a transfer on an order it was not sent for) | **0** | every attached transfer |
| False auto-closes (closed where the truth says it must stay open) | **0** | 195 orders the truth keeps open |
| Auto-match rate on closable orders | 1,765 / 1,765 = 100% | 1,765 |
| Auto-closed share of all orders | 1,765 / 1,960 = 90.1% | 1,960 |
| Decision agrees with truth | 1,960 / 1,960 | 1,960 |
| Decisions | matched 1,475 · matched with difference 290 · suggested for review 76 · exception 119 | 1,960 |

How to read this: the ground truth is derived from how each order was built and from the documented rules
(`docs/MATCHING_RULES.md`), never by running the engine. So 100% agreement shows the engine does what the rules
say on the situations the generator plants. It is **not** an accuracy figure for real customer data and must not
be quoted as one (§7). Real-world false-match rate stays **not measured** (§3).


## 9. Explanations and bands (v3 Step 3, 17 Dec 2026, base `v1/integrated` 9976e28)
**Synthetic · fictional data.** Same command (`npm run eval:timed-run`, now reports `explanations`). Code:
`src/lib/clearline/merchant/explain.ts`, test `tests/clearline/merchant/explain.test.ts`.

Every record gets one deterministic plain-English sentence (no LLM) and a High / Medium / Low band by a stated rule
(docs/DECISIONS.md B8). The band is **not a probability** and no % is shown.

| Measure | Result | n |
|---|---|---|
| Records with a sentence naming their order | 1,960 / 1,960 | 1,960 |
| Bands | High 1,475 · Medium 290 · Low 195 | 1,960 |
| High or Medium on an order the truth keeps open ("confident wrong") | **0** | 195 orders the truth keeps open |
| Low-band records that say what evidence would decide them | 195 / 195 (every one of the 59 engine rules has an entry, tested) | 195 |

What this does not show: that the sentences are clear to a finance user (needs the timed user test, Step 12), or
anything about real data (§3).

## 10. Split proposals (v3 Step 3, 17 Dec 2026)
Code `src/lib/clearline/merchant/split.ts`, test `tests/clearline/merchant/split.test.ts` (DECISIONS B9). Proposal only;
it changes no engine decision.

| Check | Result | n |
|---|---|---|
| Same fitting combinations as brute force over every subset (when fewer than the 5-fit cap) | agree | 300 seeded random cases, 2–10 invoices |
| Worst case at the bounds (20 invoices, no fit) | under 1 s (test limit) | 1 |

Not measured: how often real customers pay several invoices in one transfer, or how often the fit is ambiguous. That needs labelled real data (§3).

## 11. Ranked review candidates (v3 Step 3, 17 Dec 2026)
Code `src/lib/clearline/merchant/rank.ts`, test `tests/clearline/merchant/rank.test.ts` (DECISIONS B10). Fellegi–Sunter
log2 evidence per field; rank and explain only. **The m/u values are hand-set and have never been fitted or measured.**
No precision, recall or calibration figure exists for this ranking yet (needs labelled data, §3). Tests check behaviour
only: field order, close calls, determinism.

## 12. 5,000-payment synthetic benchmark (v3 Step 3, 17 Dec 2026, base `v3/step4-journal-balance` 52e64d6)
**Synthetic, fictional data. Not accuracy on real payments** (DECISIONS B3): the truth comes from the documented rules,
so agreement shows the engine follows its rules on every planted case. Re-run: `npm run eval:timed-run -- --bench`
(seed 20261218, month 2026-11, 50 customers, Tron + Ethereum, two entities). Test: `tests/clearline/synthetic/benchmark.test.ts`.

| Measure | Result | n | 95% Wilson |
|---|---|---|---|
| False auto-closes (closed an order the truth keeps open) | **0** | 488 orders the truth keeps open | — |
| Wrong attachments (transfer put on the wrong order) | **0** | 4,900 orders | — |
| Auto-match rate on non-ambiguous orders (WOW 2 target ≥ 90%) | **4,412 / 4,412** | 4,412 | 99.91%–100% |
| Decision equals the truth | 4,900 / 4,900 | 4,900 (100 `unpaid` orders not evaluated) | 99.92%–100% |
| Engine time, both entities, in-process | 765 ms; first entity's result 541 ms | one run on the build container | — |

Per scenario (orders · closable by truth · closed by engine · false closes): exact 3,437·3,437·3,437·0 ·
sender_side_fee 250·250·250·0 · rate_difference 150·150·150·0 · underpayment_within 100·100·100·0 ·
underpayment_beyond 100·0·0·0 · overpayment_within 100·100·100·0 · overpayment_beyond 75·0·0·0 ·
late_settlement 100·100·100·0 · requote_within 75·75·75·0 · requote_beyond 50·0·0·0 · partial_completed 75·75·75·0 ·
partial_open 75·0·0·0 · duplicate_amount 50·50·50·0 · amount_coincidence 50·50·50·0 · held_by_provider 38·0·0·0 ·
unknown_batch 25·0·0·0 · policy_band_small 25·25·25·0 · policy_band_large 25·0·0·0 · credit_mismatch 20·0·0·0 ·
lookalike_token 20·0·0·0 · no_chain_transfer 20·0·0·0 · pending_claim 20·0·0·0 · pending_claimed_paid 20·0·0·0.
Every scenario's decision agreement is orders/orders. The full JSON (with intervals per scenario) is what the command prints.

Where this benchmark is still thin (honest list):
- **Not in it yet:** split payments as orders (split is a separate proposal, §10), reorgs, FX rounding of a quoted rate,
  batch ambiguity across settlements. Wrong network, address poisoning and counterfeit tokens appear only as the
  `disabled_network`, `lookalike_unattributed` and `lookalike_token` cases (≥ 1% / 0.1% / 0.4% of payments).
- Time excludes upload, parsing, the database and chain reads; time-to-first-result for WOW 1 is measured in Step 12.
- Real-transfer replay set: still blocked on F4.

## 13. Step 12 re-run of the 5,000-payment benchmark on the whole stack (18 Dec 2026, base `v3/step11-replay-demo` 571913c7)
**Synthetic, fictional data. Not accuracy on real payments** (DECISIONS B3). Same command and seed as §12
(`npm run eval:timed-run -- --bench`), run on top of every Step 4–11 PR, to check that nothing built since Step 3 changed
a decision. One run on the build container.

| Measure | §12 (Step 3) | §13 (whole stack) |
|---|---|---|
| False auto-closes | 0 of 488 | **0** of 488 |
| Wrong attachments | 0 of 4,900 | **0** of 4,900 |
| Auto-match on non-ambiguous orders | 4,412 / 4,412 | **4,412 / 4,412** (95% Wilson 99.91%–100%) |
| Decision equals the truth | 4,900 / 4,900 | **4,900 / 4,900**, 0 disagreements |
| Bands High / Medium / Low | — | 3,687 / 725 / 488; 0 without a sentence, 0 confident-wrong, 0 Low without evidence |
| Engine time, both entities | 765 ms | 589 ms; first result 430 ms (in-process; excludes upload, database, chain reads) |

Still thin, as in §12; the real-transfer replay set is still blocked on F4.
