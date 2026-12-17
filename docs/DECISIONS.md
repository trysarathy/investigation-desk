# Decisions

One line per decision, with one line of reasoning. Newest at the bottom. "Founder" means Aashmiin decided it. "Build" means it was decided during the build under the v3 rules ("decide, record, continue"), and the founder can reverse it.

Earlier founder decisions D1–D9 are in `docs/PLAN_30_DAY.md`. They are not repeated here.

## Open founder decisions (raised, NOT decided)

| # | Question | Suggestion, for the founder only | Blocks |
|---|---|---|---|
| F1 | Write-off tolerance | ±2.50 USD or 0.1%, whichever is lower | Changing the band in the engine. The engine keeps today's policy until F1 is answered. |
| F2 | Real Xero posting for any pilot tenant | Keep preview-only (`CLEARLINE_XERO_POSTING` unset) until the posting rules are signed off | Any real ledger write |
| F3 | Site pricing | Hypothesis: US$300 pilot, then US$200/month. Unvalidated. | Pricing copy on the marketing site |
| F4 | Public address for the replay demo | none | The public replay demo and the real-transfer replay benchmark |
| F5 | Worker hosting | Same as D9: still open | Moving chain jobs off Vercel cron |

## Build decisions, 17 Dec 2026 (v3)

| # | Decision | Reason |
|---|---|---|
| B1 | The first timed run uses the synthetic month, not the replay set | The replay set needs F4 and provider network access. The synthetic month has ground truth, so false matches can be counted exactly. |
| B2 | Auto-match rate is reported over orders the truth says are closable, and also over all orders | A world built with planted problems would otherwise look worse by design. Both numbers are shown. |
| B3 | Synthetic results are never called "accuracy" | The truth comes from the documented rules, so agreement shows rule-following, not real-world accuracy (D5). |
| B4 | USDC on Tron stays unsupported | Circle stopped supporting USDC on Tron. Adding it would claim a route issuers no longer back. |
| B5 | The v3 connector interface wraps the existing adapter contract instead of replacing it | The existing contract already has a conformance test. A rewrite would only add risk. `discover()` and the period argument are added as a thin layer. |
| B6 | (To build, next PR) The issuer freeze check will read the issuers' public read-only functions (`isBlackListed` on USDT, `isBlacklisted` on USDC) and will hold the order for review when it cannot read | A frozen address is a fact worth showing. "Could not check" must not read as "not frozen". |
| B7 | Ideas outside the wedge go in `docs/LATER.md`, not in code | Keeps v3 on the wedge. |
| B8 | High / Medium / Low is a stated rule over the engine's decision (High = matched with no difference, Medium = matched with a difference inside policy, Low = not closed), not a score | No labelled real data exists to calibrate a score (§6.7). A band that can only be High when the engine already closed the payment cannot over-claim; Fellegi–Sunter ranking of review candidates comes in a later Step 3 PR. |
| B9 | Split (1 payment → N invoices) is a proposal only: bounded subset-sum over ≤ 20 open invoices, 2–6 per combination, stop at 5 fits; even a unique fit needs a person to confirm, more than one fit is ambiguous and nothing is chosen | §6.2 rule 5 says ambiguous splits are never automatic. Bounds keep the worst case at ~60k nodes; beyond 20 open invoices it refuses instead of guessing. Wiring it into the review screen comes with Step 8. |
| B10 | Review candidates are ranked Fellegi–Sunter style over reference, customer wallet, amount, date and network with hand-set m/u values (`FS_PARAMS`), bands at ≥ 12 bits High and ≥ 5 bits Medium, and a "too close to call" flag when the top two are within 2 bits | §6.4: rank and explain only. The m/u values are ASSUMPTION until fitted on labelled data, so no % is shown and nothing closes from a rank. |
| B11 | The §11 benchmark is a seeded 5,000-payment, 50-customer preset of the existing generator (`benchWorld`), scored per scenario with Wilson 95% intervals; the 9 Dec month and its numbers stay as they are | Extends the set that already has ground truth instead of building a second generator; 50 customers makes repeat wallets common, the case the spec asks for. |
| B12 | Step 5 ships a `/components` page instead of Storybook; components use the `--az-*` Azure tokens with the current `--cl-*` tokens as fallback | Storybook adds a second build and dependency tree for one week's work; a page rendered from the same code shows every state and is checked by tests. The fallback lets each component land before the Azure token file is loaded app-wide. |
| B13 | `HashPill` and `SafetyAlert` only display the result of a check (contract check, freeze check, poisoning match) passed in by the caller; they never run a check themselves | The checks live in the chain and matching code with their own tests (§5.2); a component that re-derived them could disagree with the engine on screen. |
| B14 | The existing `--cl-*` tokens take the Azure hex values for their core roles (rather than every rule being rewritten to `--az-*`), and accent text uses azure-text `#0858B0` | One change reaches every existing screen without touching their markup; `tests/azure-migration.test.ts` keeps both token sets equal. `#0A6CD6` as text on tinted callouts measures 4.30–4.49:1, under 4.5:1; `#0858B0` is the spec's own azure-text token. |
| B15 | The First close page ships with the demo-company run working end to end and "Run on my data" shown switched off with a plain note, until reading the person's own wallets is wired in the next PR; the Tron checksum uses `@noble/hashes` sha256 instead of `node:crypto` | A button that looked live but ran nothing would be a fake; the page and its progress events are the same either way. `@noble/hashes` gives the same digest and lets the wallet check run in the browser (`next build` refused `node:crypto` in a client page). |
| B16 | "Run on my data" on the First close page reads the pasted wallets for the chosen month in UTC, read-only, saves nothing, and then sends the person to the existing upload page to confirm invoice columns before matching; it needs a signed-in session and the gated live chain client (`CLEARLINE_CHAIN_LIVE=1`), and says so in plain words when that is off | The merchant engine matches transfers through invoices with deposit address and quote terms; matching bare transfers against an unconfirmed CSV would be a guess. UTC because there is no company (and so no timezone) yet at that point. The session keeps strangers from spending the workspace's chain-provider quota. |
| B17 | The clear line on `/payments` and `/payments/[id]` is built from the payment's legs: instruction → Invoice, provider → Provider record (proven only when the on-chain transfer is also linked, otherwise "provider claim only"), chain → On-chain transfer, bank → Bank credit; anything under review or a failed lookup is pending, expected-but-absent is missing; Settlement batch is always pending with "not tracked for this payment yet"; the ledger leg is not on the rail | A provider's status is a claim, not proof (§1). This payment model has no settlement-batch leg yet (batch view is Step 10), so showing it proven or missing would both be untrue. The ledger is the accounting side, shown in the legs table below the rail. |
