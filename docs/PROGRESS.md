# Progress: master prompt v3 build order

## Sunday deadline (all 12 steps by Sun 20 Dec 2026, 23:59 SGT)
| Step | Deadline (SGT) | State |
|---|---|---|
| 1 Stabilise | done | **Done** (merged, CI green). #296 closed as stale: its text is superseded by this file |
| 2 Foundations | done | **Done** (#297, #299, #300 merged 17 Dec) |
| 3 Matching engine v2, benchmark, MATCHING_EVALS | Fri 18 Dec 10:00 | **In progress**: #292 timed run (merged); explanations, bands and "what evidence would decide this" (#301, tested: 10 unit tests, timed run 1,960 records, 0 confident wrong); split 1 → N proposals (#302, stacked on #301, brute-force check on 300 cases). ranked review candidates (Fellegi–Sunter, no %, #303, stacked on #302); 5,000-payment, 50-customer benchmark with per-scenario scores and Wilson intervals (stacked on #304; tested: 0 false auto-closes, 0 wrong attachments, 4,412/4,412 non-ambiguous closed, MATCHING_EVALS §12). Step 3 is complete once this stack merges. Next: wire explanations into the payment and exception screens (Steps 7–8); accounting layer (Step 4) |
| 4 Accounting layer, POSTING_RULES.md | Fri 18 Dec 18:00 | **Built, done once #304 and #306 merge** (the §7 table flagged NEEDS ACCOUNTANT SIGN-OFF is at the top of `docs/POSTING_RULES.md`; real posting stays off, F2): journal-balance test on the synthetic month (#304: every proposed journal balances, AR never over-credited); §7 coverage (`SECTION7_COVERAGE`: all ten §7 cases have a balanced proposal with the right line on the synthetic month, or an explicit no-entry reason; every journal dated in the entity's timezone and linked to its evidence; #306, stacked on #305). Period locks already tested (`tests/control/period-close.test.ts`). Next: POSTING_RULES.md §7 table flagged for sign-off; suspense moves to Step 8 as an exception fix (its credit side needs the accountant) |
| 5 Design system, Azure tokens, components page | Sat 19 Dec 02:00 | **In progress**: Azure tokens, contrast and palette lint already exist and are tested (`src/styles/azure-tokens.css`, `tests/azure-tokens.test.ts`, `tests/palette-lint.test.ts`). The clear line: `EvidenceRail` + `MiniRail` with one model for words, glyphs and summary, and a `/components` page (B12) (#307, stacked on #306; 8 tests; checked in a browser at 1280 and 390 px, no horizontal scroll). `CostWaterfall` (exact bigint, signed residual vs tolerance; stacked on #307; 7 tests; checked in a browser at 1280 and 390 px). `HashPill` (copy, explorer link, token · network badge, wrong-network / wrong-token / contract warnings in words) and `SafetyAlert` (counterfeit token, look-alike address, wrong network, frozen address; evidence, next step, never automatic) (stacked on #308; 10 tests; browser 1280 and 390 px, 0 px overflow). `CompletenessMeter` ("can I close?": matched by system / approved by a person / open / missing data, every count a link, % floors so it never reads 100.0% with anything open; stacked on #309; 7 tests; browser 1280 and 390 px, 0 px overflow). `FixPreview` (exact journal lines for a suggested fix, debit/credit totals, "Balanced" or signed imbalance that blocks approval, "Preview only. Nothing is posted to Xero" while posting is off, pending-sign-off flag; maps engine `JournalProposal`s; stacked on #310; 7 tests; browser 1280 and 390 px, 0 px overflow). Azure tokens loaded app-wide (`src/app/layout.tsx` imports `azure-tokens.css`; the core `--cl-*` roles now carry the Azure values in light, dark and system-dark; `tests/azure-migration.test.ts` keeps them in step; all 164 contrast pairs in TOKENS.md recomputed and pass; stacked on #311; full suite 3,843 tests green, `next build` green; browser at 1280 and 390 px: `/components`, `/`, `/payments` render on #F7F8FB with `--az-*` defined; `/payments` at 390 px has 17 px horizontal overflow that this colour-only change does not cause, fixed in Step 7 with the new Payments table). Midnight nav: the shell sidebar is `--az-nav` (#0B1020 light, #070B16 dark) with nav-text labels and an azure active item (colour + weight + bar), in both themes (stacked on #312; `tests/midnight-nav.test.ts`; full suite 3,846 green; browser light/dark at 1280 and 390 px, 0 px overflow on `/`). Step 5 is complete once this stack merges; Storybook replaced by the `/components` page (Build decision). Next: Step 6 (WOW 1 onboarding) |
| 6 WOW 1 onboarding | Sat 19 Dec 10:00 | **In progress**: wallet paste auto-detect (`src/lib/clearline/onboarding/wallets.ts`: Ethereum vs Tron, EIP-55 and Tron base58check checksums, token contract pasted by mistake, zero address, duplicates, ≤ 50 per paste, stablecoins per network taken from the readers' `TOKENS` list: Ethereum USDC + USDT, Tron USDT; every problem a plain sentence; stacked on #313; 12 tests). The one-screen First close page `/clearline/first-close` (wallets with live detection, Connect Xero or invoices CSV, period, Run) with live progress streamed from real run events (`firstCloseRun`: transfers read per network, invoices found, each company matched, then the summary; counts taken from the data) and the demo-company escape hatch (`GET /api/clearline/first-close/demo`, fictional month, labelled) and the invoices CSV check (`checkInvoicesCsv`: reads the CSV in the browser, proposes columns with the upload page's `suggestMapping`, says "Found N invoices" or which needed column is missing; a proposal only) (#315, stacked on #314; 13 tests incl. the streamed route; full suite 3,870 green, `next build` green; browser at 1280 and 390 px: demo run streams 7 lines to "1,765 of 2,000 invoices matched (88.2%), 76 for review, 119 exceptions" in 0.3 s engine time, 0 px overflow; a 2-invoice CSV shows "Found 2 invoices" and four proposed columns at both widths). "Run on my data" now reads the pasted wallets for the month through `chainAdapter`/`readPeriod` (read-only, saves nothing, signed-in session, gated live client; plain 503 sentence when chain reads are off) and streams per-network counts, per-token totals, not-final and wrong-contract counts, and any wallet that could not be read, then links to the upload page to confirm invoices (#316, stacked on #315; B16; `POST /api/clearline/first-close/own`; 6 tests on a recorded client incl. out-of-month, counterfeit contract, not-final and a failing provider; full suite 3,876 green, `next build` green; not run against a live provider from the sandbox). Step 6 is complete once this stack merges; matching a person's own month end to end goes through the existing upload → run path and is covered by the Step 12 e2e. Next: Step 7 |
| 7 WOW 3 evidence view, Payments, Close cockpit | Sat 19 Dec 10:00 | **In progress**: the clear line on every payment — `railFromLegs` maps a payment's legs onto the five nodes (provider record proven only when the on-chain transfer is also linked, otherwise "provider claim only"; review and failed lookups pending; settlement batch pending "not tracked for this payment yet" until Step 10; B17); `MiniRail` column in the `/payments` table, `EvidenceRail` at the top of `/payments/[id]`, with a `HashPill` per on-chain transfer (0x hash with explorer link, token · network badge; wrong network / wrong token against the instruction and the issuer-contract check in words; a network Clearline holds no issuer contract for says "not checked yet") (#317, stacked on #316; `tests/payments-rail.test.ts`, 11 tests; full suite green, `next build` green; browser at 1280 and 390 px on the imported test fixtures: payment page opens in about 110–130 ms, 0 px overflow). Next: cost waterfall on the payment page; the Close cockpit |
| 8 WOW 4 exceptions inbox, approvals | Sat 19 Dec 20:00 | Not started |
| 9 WOW 5 certificate, evidence pack, auditor links | Sat 19 Dec 20:00 | Not started |
| 10 Batch view, Connect, Admin | Sun 20 Dec 08:00 | Not started |
| 11 Replay demo + marketing pages | Sun 20 Dec 08:00 | Not started; public address (F4) will be a config value, founder's one input |
| 12 Full benchmark, Playwright e2e, perf, security, READY_BY_SUNDAY.md | Sun 20 Dec 20:00 | Not started |

Updated after every PR. "Done" means merged with CI green. Founder decisions (F1–F5) are in `docs/DECISIONS.md`; the founder answers them; this file only tracks what they block.

| Step | What | State | PRs |
|---|---|---|---|
| 1/12 | Stabilise | **Done** | #283, #284, #285, #288, #290, #291 (four embarrassments), #265–#271 (six issues), #295 (critical Vite advisory, CI timeout) |
| 2/12 | Foundations: connector interface in code, canonical records, chain safety | **Done** | #293 (design), #294 (freeze reader), #297 (freeze rule in the engine), #299 (SourceAdapter in code), #300 (freeze checks stored and fed to the engine) |
| 3/12 | Matching engine v2, benchmark, `MATCHING_EVALS.md` | In progress | #292 (synthetic timed run), explanations + High/Medium/Low bands (MATCHING_EVALS §9) |
| 4/12 | Accounting layer, `POSTING_RULES.md` flagged for sign-off | Not started | |
| 5/12 | Design system and Storybook | Not started | |
| 6/12 | WOW 1: onboarding | Not started | |
| 7/12 | WOW 3: evidence view, Payments table, Close cockpit | Not started | |
| 8/12 | WOW 4: exceptions inbox and approvals | Not started | |
| 9/12 | WOW 5: certificate, evidence pack, auditor links | Not started | |
| 10/12 | Batch view, Connect, Admin | Not started | |
| 11/12 | Public replay demo and marketing site | **Blocked on F4** for the public address | |
| 12/12 | Full benchmark, timed user tests, performance, security | Not started | |

## Step 4 plan (written 17 Dec, for the next run)
Much of the accounting layer already exists (`src/lib/clearline/merchant/journal.ts`, `posting-rules.ts`, `src/lib/clearline/accounting/periods.ts`; POSTING_RULES.md §0 approved 8 Dec). Against master prompt §7, still to do:
1. Done: every proposed journal on the synthetic month balances (#304); every §7 case has a balanced proposal or an explicit "no entry" reason (`src/lib/clearline/merchant/section7-coverage.ts`, tested). Network fee is "no entry" per POSTING_RULES C4 (the sender pays gas; Clearline never sends).
2. Unidentified receipt → suspense: moved to Step 8 (the exceptions inbox fix "Suspense account"). What the suspense entry credits is an accounting choice (SUS is DRAFT in POSTING_RULES §2), so it is a founder/accountant question, not built here.
3. FX1/FX2 and the token-priced pattern stay `drafted_not_built` and flagged for accountant sign-off. Real posting stays off (F2).

## Step 1: Stabilise (done 17 Dec 2026)
- CI: 14/14 green on every v3 PR after #295. Main causes fixed: a critical Vite advisory (GHSA-p4f5-76q4-ffq7) and the control-db job hitting its 15-minute limit with all 901 tests passed.
- Four embarrassments: all fixed and merged. Xero posting gated (#284, #290), `/verify` link (#283), 90-day deletion cron (#285), sample company built on the server by a service account (#288, #291).
- Six test-month issues: all merged (#265–#270).
- Still open, needs the founder: confirm `DATABASE_RETENTION_URL` is set on Vercel. It cannot be checked from here.

## Step 2: Foundations (built 17 Dec 2026)
- Connector interface in code: `SourceAdapter { discover, fetch(period), normalise }` wraps the existing chain, file and bank adapters (#299).
- Canonical records: the engine's `ReconcileInput` types are the canonical records; every adapter maps to them (ARCHITECTURE §4 mapping table).
- Chain safety, in order: token allowlist, finality, address poisoning, issuer freeze. The freeze check is now read (#294), stored per run (#300) and applied by the engine (#297): frozen deposit is an exception, frozen sender or a failed check goes to review.
- Not done here, on purpose: moving the server's bank upload onto `bankAdapter` (it works today; moving it gains nothing for a pilot).

## Blocked
| What | Waiting on |
|---|---|
| Real-transfer replay benchmark and public replay demo | F4, plus network access to a chain data provider |
| Changing the write-off band | F1 |
| Any real Xero posting | F2, plus accountant sign-off of `POSTING_RULES.md` |
| Marketing-site pricing copy | F3 |
| Moving chain jobs off Vercel cron | F5 |
