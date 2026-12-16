# 30-day plan: 14 Dec 2026 to 12 Jan 2027 (v2, Azure)

Master prompt v2 (Azure), "First output", item 6. It replaces the 13 Dec plan, which targeted the teal Ledger palette. The plan ends in two things: a **deterministic, accessible demo** and a **pilot-ready build**. Inputs: `docs/STEP0_AUDIT.md` (§7 is the 14 Dec update), `docs/THEORY.md` (the maths, PR #280), the Azure tokens and notes (PR #279) and the wireframes for screens A, B and C (PR #281).

How the plan works:
- Each line is one PR of about 300 changed lines or less, a draft against `v1/integrated`, with tests. The founder merges. CI must be green first. Agents never merge, never push to main and never force-push.
- **[APPROVAL]** marks matching, money, posting or audit-logic changes. These need the founder's sign-off on a written note before code. Nothing in this plan lets more payments match automatically.
- **[FOUNDER]** marks a decision only the founder can make. **[LAWYER]** and **[ACCOUNTANT]** mark points to check with a professional. They are not settled here.
- Dates assume one engineer-equivalent of agent work per day, with no work on 25 Dec or 1 Jan. They are a plan, not a promise. Slips are reported in the evening email.
- Synthetic data only. Never a production or hosted database. The demo password lives only in an environment variable.

## Priorities, in order

1. **Nothing false in front of a bank.** The four embarrassments first (STEP0_AUDIT §7.4), then the unsupported claims (decision D5).
2. **The demo is the same every time.** Fixed clock, fixed seed, no network, the same hashes on every run.
3. **Accessible and on-palette by test, not by opinion.** Contrast, colour-blind simulation, palette lint, axe, keyboard and 390 px checks run in CI.
4. **Screens A, B and C** on Azure, replacing the current pages behind a flag.
5. **Pilot hardening:** error pages, teardown, backups, India data fields.

## Decisions, already taken in the v2 brief

| # | Decision | What it means for the build |
|---|---|---|
| D2 | Left navigation, 240 px, collapsing to 64 px; groups Close, Payments, Exceptions, Batches, Evidence, Connect, Admin; 56 px top bar with company, period, data freshness, ⌘K, theme, user | #272's top sections are re-grouped into the left nav; its tests are kept |
| D3 | Azure replaces teal. No green, teal, olive or brown anywhere; never green for success | Palette lint in CI; the 26 existing uses are removed in week 1 |
| D4 | Confidence is High, Medium or Low with reasons; no number until calibrated | No percentages or weights on any screen |
| D5 | Remove unbacked claims: Triple-A adapter, hosted KMS, bank-account encryption, USDC on TRON, probabilistic confidence | Copy pass in week 1 |

## Decisions taken by the founder on 16 Dec 2026

| # | Decision | What it means for the build |
|---|---|---|
| D6 | "Write a DRAFT journal in Xero" is blocked while posting is off | `CLEARLINE_XERO_POSTING` gates drafts as well as posting: 403 `POSTING_DISABLED`, no button (#290) |
| D7 | Staging's deletion job stays as it is (`purge-uploads`, daily 03:10 SGT) | No change to `ops/do/app.staging.yaml`. Staging therefore writes no `retention_runs` row: deletion proof comes from production's Vercel cron only (#285) |
| D8 | The sample company is built by a named service account, not by a person | A service account that cannot sign in, is not a platform operator, and is Admin of a sample company only while it is built (drizzle/0111, PR stacked on #288) |
| D9 | Job hosting stays open | Where reconcile and other background jobs run in production (Vercel has no worker process) is not decided. ARCHITECTURE.md keeps it marked unsettled; nothing in this plan assumes an answer |

Still open for the founder **[FOUNDER]**: where background jobs run in production (D9, left open); the 48-hour "no deletion run" warning threshold (default: keep 48 hours).

## Week 1 (14–22 Dec): stop the embarrassments, land Azure

| PR | What | Acceptance | Owner |
|---|---|---|---|
| 1.1 | `/verify` links → `/control/verify` | Test: every internal `href` in `src/app` has a page or route behind it; fails if the fix is reverted | frontend (done, PR to open) |
| 1.2 | Xero posting preview-only unless `CLEARLINE_XERO_POSTING=1`; month-end and Ledger copy made true | Server refuses with 403 `POSTING_DISABLED`; no Xero call and no log row when off; copy tests | accounting (done, PR to open) [APPROVAL] |
| 1.3 | Vercel cron for the 90-day retention pass; Admin sees recent deletion runs | Route tests (401, 503, run, failure); RLS test: an Admin sees only their own counts; production proof needs `DATABASE_RETENTION_URL` set by the founder | devops (done, PR to open) |
| 1.4 | Sample company built server-side, idempotent and leased; visible failure state; no invites until finished | Two builds give the same rows; a failing step records the error and retries; "0 of 98" cannot persist silently | backend (in progress) |
| 1.5 | Azure tokens, palette lint, contrast and colour-blind tests (PR #279, re-themed) | CI fails below 4.5:1 text or 3:1 UI, on any new forbidden hue, and on a snapshot change under simulated colour blindness | design (done, push pending) |
| 1.6 | Remove the 26 baseline greens, teals and browns (STEP0_AUDIT §7.2): map `--cl-*` status tokens to Azure; report CSS; demo provider brand | Palette baseline file is empty; visual check at 1440 and 390, light and dark | design |
| 1.7 | Claims pass (D5) over in-app copy, docs and the demo script | Every remaining claim is VERIFIED with a file; a test greps for the five removed claims | research |

## Week 2 (23–29 Dec, no work on 25 Dec): Azure foundation and Storybook

| PR | What | Acceptance | Owner |
|---|---|---|---|
| 2.1 | Self-host Inter (tabular figures) and IBM Plex Mono (hashes only); type scale from the brief | No external font request; licence files committed with the fonts | design |
| 2.2 | App shell per D2: left nav, top bar with data freshness, 32 px violet sample banner | e2e: keyboard order, skip link, banner on every sample page, period survives navigation | frontend |
| 2.3 | Storybook with the Azure components: `StatusChip`, `AmountCell`, `TimeCell`, `HashPill`, `EvidenceRail`, `CompletenessMeter`, `ConfidenceReasons` | Every story passes axe in light and dark; stories run in CI | frontend |
| 2.4 | axe and the 390 px horizontal-scroll check for every merchant page in CI | CI fails on any violation | qa |

## Week 3 (30 Dec–5 Jan, no work on 1 Jan): screens A, B and C

| PR | What | Acceptance | Owner |
|---|---|---|---|
| 3.1 | Screen A, month-end cockpit, behind `CLEARLINE_AZURE_UI=1`: completeness meter, auto-match rate, open exceptions, last data load, blockers | Every number links to the rows behind it; Lock disabled with the reason | frontend |
| 3.2 | Screen B, payment evidence: rail (proven, claimed, pending, broken), cost waterfall, confidence with reasons and alternatives, finality, audit trail | Figures equal the engine's to the minor unit; no confidence number (D4) | frontend |
| 3.3 | Screen C, exceptions queue: J/K/Enter/A/R/N/E, ⌘/Ctrl+Z undo, ?; 480 px drawer; grouped tabs | e2e: every shortcut works; focus returns to the row after the drawer closes | frontend |
| 3.4 | Bulk actions with preview and 30-second undo, for assign and note only | Undo restores the exact prior state; the audit log records both actions | backend [APPROVAL] if it touches write-offs (it must not) |
| 3.5 | Screens D to J from the brief as wireframes first (batches, evidence pack, connect, admin, etc.), founder picks the order | Each wireframe passes the same tests as A, B and C | design |

## Week 4 (6–12 Jan): deterministic demo, pilot-ready build

| PR | What | Acceptance | Owner |
|---|---|---|---|
| 4.1 | Deterministic demo: fixed clock (13 Dec 2026, 09:41 SGT), fixed seed, recorded chain reads only, no outbound network | Two fresh runs give byte-identical evidence-pack hashes; the run fails if any outbound request is attempted | backend |
| 4.2 | Demo script walks A → C → B by keyboard only | Playwright runs it with no mouse events | qa |
| 4.3 | Demo teardown: one command removes the sample company, its uploads and its sessions, and writes a deletion record | DB test: no row for the company remains; the record lists what was removed | backend |
| 4.4 | India data fields (for example PAN, GSTIN, state code on the customer record) as optional, validated fields with no tax logic | Format validation only; no tax conclusion in copy **[ACCOUNTANT]** | backend |
| 4.5 | Pilot-ready checklist: backups and a tested restore, secret scan, dependency audit, error pages, uptime check, runbook | Checklist in `docs/OPERATIONS.md` with dates and who checked | devops |

## Quality gates (every PR)

- `tsc`, lint, unit, control-db and e2e suites green; no test reported as passed that did not run.
- Palette lint, contrast (4.5:1 text, 3:1 UI) and colour-blind snapshots green.
- axe 0 violations and no horizontal scroll at 390 px on any page the PR touches, light and dark.
- Motion 120–180 ms and none under reduced motion; 8-point spacing; tabular figures for amounts.
- PR body: what changed, what was tested, what is still assumed, and what could embarrass us in a bank's technical review.

## The last milestone: what "done" means on 12 Jan

**Deterministic, accessible demo.**
- [ ] Two clean runs give the same screens, numbers and pack hashes.
- [ ] No network calls during the demo; recorded chain reads only.
- [ ] axe: 0 violations on every demo page at 1440 and 390 px, light and dark.
- [ ] Every token pair passes 4.5:1 (text) or 3:1 (UI); no green, teal, olive or brown; CI enforces all three.
- [ ] The whole script runs by keyboard alone; focus is always visible.
- [ ] Every screen carries the violet "Sample · fictional data" banner.

**Pilot-ready build.**
- [ ] The four embarrassments fixed and merged (founder), CI green on `v1/integrated`.
- [ ] No claim in the product, site or deck that STEP0_AUDIT marks as an ASSUMPTION.
- [ ] Retention runs in production, with proof the Admin can see.
- [ ] Sample-company build cannot get stuck silently; teardown is one command.
- [ ] Root error pages; no stack traces shown to users.
- [ ] The posting rules are signed by the founder; accounting treatment reviewed by an accountant **[ACCOUNTANT]**.
- [ ] Whether Clearline needs any licence or registration in Singapore or India reviewed by a lawyer **[LAWYER]**.

## Not in these 30 days

- Fellegi–Sunter scoring, calibration and any change to what auto-matches (THEORY §3, §5). This needs labelled data first and is [APPROVAL].
- Candidate-combination view for batch matching (THEORY §4).
- "What was known when" as a true as-of replay. The top bar shows data freshness; replay needs event sourcing.
- QuickBooks posting, a hosted KMS, more chains.

## Risks

| Risk | Effect | Mitigation |
|---|---|---|
| `DATABASE_RETENTION_URL` not set on Vercel | The cron refuses every day; no production proof | The refusal is visible (503, error event, Settings warning); the founder sets it |
| UX PRs #272–#277 conflict with the Azure shell | Rework | Re-theme them onto Azure tokens before 2.2, or merge them first and re-group in 2.2 |
| Holidays (25 Dec, 1 Jan) and founder availability | Merges slip | Week 4 has slack; drop 3.5 first |
| Azure UI behind a flag drifts from the old UI | Two UIs to test | Retire the old pages in the first week after the pilot starts |
| Citations unverified (hosts blocked here) | A wrong date or title in THEORY | Verify from an unrestricted network before anything is published |
