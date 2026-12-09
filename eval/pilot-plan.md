# Proposed pilot plan

**Shape:** 6 weeks, free, read-only, on **one past month** of the customer's own data. Clearline never moves money and never needs wallet keys.

**Best-fit pilot customer:** a Singapore gateway or merchant whose volume is mostly **USDT on TRON and USDT/USDC on Ethereum**, settling in **SGD or USD**. (Those are the networks and currencies that work today.) [VERIFIED in this run]

## Before week 1 (our side, ~1 week of build)
Must-fix items from REPORT.md: B-01, B-02, B-03, B-04, B-05, B-14. Without B-02 a typical export matches 0%; without B-03 auto-close stays near 38%.

## Week by week

| Week | What happens | Who | Success check |
|---|---|---|---|
| 0 | Data-sharing agreement, NDA; agree which month; customer sends one *sample* of each export (10 rows) | Aashmiin + customer finance lead | Sample files map without errors |
| 1 | Load one full past month (orders, provider export, settlement report, settlement lines, bank statement) | Customer ops + Aashmiin on a call | All files in; rejected rows < 1% |
| 2 | First run; walk the exceptions together; compare with the customer's own close for that month | Customer controller | Every difference between Clearline and their close is explained |
| 3 | Tune: map status words, tolerances, bank aliases; re-run | Aashmiin | Auto-closed rate ≥ 80% of clean payments |
| 4–5 | Second month, run weekly as it happens (not historical) | Customer ops analyst | Analyst uses Clearline instead of the spreadsheet for one week |
| 6 | Review meeting: results, time saved, decision | Customer finance head | Go / no-go on a paid plan |

## Pilot success measures (agree them in writing up front)
- **False matches: 0.** Non-negotiable. (0 in this test.) [VERIFIED]
- Auto-closed ≥ 80% of payments that the customer agrees are clean. (95% at payment level today; 38% after batch tie-out until B-03 is fixed.) [VERIFIED]
- Every planted or real "unidentified receipt" and "provider says paid, nothing on-chain" found.
- Month-end close for that entity at least 50% faster than their last close [ASSUMPTION: to be measured with them].
- Controller says the evidence pack would satisfy their auditor.

## Risks to name honestly
- No SOC 2 report yet; data stays in one hosted Postgres; uploads are encrypted and deleted after 90 days. Offer to run the pilot on anonymised exports if their compliance team prefers.
- Polygon/Solana/EUR volume will not reconcile yet.
- Journal export is a file for a sandbox ledger; nothing posts to their books.
