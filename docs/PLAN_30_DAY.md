# 30-day plan: 14 Dec 2026 to 12 Jan 2027

Master prompt, "First output", item 6. The plan ends in two things: a **deterministic, accessible demo** and a **pilot-ready build**. Its inputs are `docs/STEP0_AUDIT.md` (what exists and what breaks), `docs/THEORY.md` (the maths), `docs/design/LEDGER.md` (tokens and components) and the wireframes in `docs/design/wireframes/`.

How the plan works:
- Each line is one PR of about 300 changed lines or less, a draft against `v1/integrated`, with tests. The founder merges. CI must be green first.
- **[APPROVAL]** marks matching, money, posting or audit-logic changes. These need the founder's sign-off on a written note before code. Nothing in this plan lets more payments match automatically.
- **[FOUNDER]** marks a decision only the founder can make. **[LAWYER]** and **[ACCOUNTANT]** mark points to check with a professional. They are not settled here.
- Dates assume one engineer-equivalent of agent work per day, with no work on 25 Dec or 1 Jan. They are a plan, not a promise. Slips are reported in the evening email.

## Priorities, in order

1. **Nothing false in front of a bank.** Fix the claims and copy listed in STEP0_AUDIT §6 before any new screen.
2. **The demo must be the same every time.** Fixed clock, fixed data, no network, the same hashes on every run.
3. **Accessible by test, not by opinion.** axe, contrast, keyboard and 390 px checks run in CI.
4. **Screens A, B and C** on the Ledger system, replacing the current pages behind a flag.
5. **Pilot hardening:** deletion that provably runs, error pages, and the sample-company build.

## Week 0: decisions (14–15 Dec)

| # | Decision | Owner | Default if no answer by 16 Dec |
|---|---|---|---|
| D1 | Merge #271, then #265–#270 (order in STEP0_AUDIT §0) | [FOUNDER] | Nothing merges; Week 1 work branches from #271's head instead |
| D2 | Left navigation (Ledger brief) or top sections (#272) | [FOUNDER] | Left nav, reusing #272's groups and tests (LEDGER.md deviation 4) |
| D3 | Keep `accent-text` #0A6E6D for teal text (the brief's #0E7C7B is 4.44:1 on tints) | [FOUNDER] | Keep it |
| D4 | Confidence: deterministic auto-close with Fellegi–Sunter only to rank and explain (THEORY §3) | [FOUNDER] | Deterministic; no score shown until calibrated |
| D5 | Which claims to remove vs qualify (STEP0_AUDIT §6.1) | [FOUNDER] | Remove from all copy until built |

## Week 1 (16–22 Dec): stop the embarrassments

| PR | What | Acceptance | Owner |
|---|---|---|---|
| 1.1 | Fix the `/verify` links on month-end and payment detail to `/control/verify` | e2e: both links return 200; a test that crawls every `href` in the merchant shell for 404s | frontend |
| 1.2 | Month-end copy: replace "nothing is posted to any ledger" with what is true (Finance can post to the Xero sandbox after sign-off) | Copy test; live-wording test updated | frontend |
| 1.3 | One status vocabulary: map `DecisionChip` and `StatusBadge` to the brief's words (Matched, Needs review, Exception, Claimed, On chain, Pending) | Unit test: every engine decision maps to exactly one label | frontend |
| 1.4 | Rule IDs only under "Technical detail" on the six pages listed in STEP0_AUDIT §3(c) | Test: no `M[0-9]\.` text outside `<details>` | frontend |
| 1.5 | Root `error.tsx` and `global-error.tsx`, plus ones for `/control/security` and `/control/platform` | e2e: a thrown error shows a plain message and a reference ID, never a stack | frontend |
| 1.6 | Sample company: drive the build from the job worker, not the operator's tab; show a failure state with the reason; block invitations until finished | DB test: an unfinished sample company is not an invite target; job test: a failing unit records the error and retries; the "0 of 98" state cannot persist silently | backend |
| 1.7 | Sample companies: hide "Upload a file" on the uploads page and say the data came from the sample pack | Test on `usesUploadPipeline` | frontend |

## Week 2 (23 Dec–29 Dec, no work on 25 Dec): Ledger foundation

| PR | What | Acceptance | Owner |
|---|---|---|---|
| 2.1 | Merge the Ledger tokens (this series' `design/ledger-tokens`) and add a contrast test that fails CI below 4.5:1 for text and 3:1 for UI | Already written; CI must stay green | design |
| 2.2 | `--cl-*` → `--ld-*` aliases so existing pages pick up the Ledger palette without a rewrite | Token test: every `--cl-` colour resolves to an `--ld-` token; visual check at 1280/390 light and dark | design |
| 2.3 | App shell: 240 px grouped left nav, 56 px top bar, 32 px fictional-data banner, period selector in the top bar (replaces per-page `EntityMonthForm`) | e2e: keyboard order, skip link, banner on every sample page, period survives navigation | frontend |
| 2.4 | `StatusChip`, `AmountCell`, `TimeCell`, `HashPill` (rename and extend `Mono`) | Unit and axe tests; tabular figures; times show zone | frontend |
| 2.5 | axe + 390 px horizontal-scroll check in CI for every merchant page (extends the crawl test) | CI job fails on any violation | qa |

## Week 3 (30 Dec–5 Jan, no work on 1 Jan): screens A, B, C

| PR | What | Acceptance | Owner |
|---|---|---|---|
| 3.1 | `EvidenceRail` (five nodes; proven, claimed and pending connectors; vertical under 720 px) | Text alternative lists each link's state; unit tests for every state | frontend |
| 3.2 | `CompletenessMeter` and Screen A (month-end cockpit) behind `CLEARLINE_LEDGER_UI=1` | Every number links to the rows behind it; Lock disabled with the reason | frontend |
| 3.3 | `CostWaterfall` from existing data (invoice → fees → FX → expected credit → residual), no new maths | Figures equal the engine's to the minor unit; a test per row | frontend |
| 3.4 | Screen B (payment evidence) with `AuditTrail` and finality per record | No confidence score shown (D4); "What would change this" from existing reasons | frontend |
| 3.5 | Screen C (exceptions queue): add R and N shortcuts, 480 px drawer, grouped tabs | e2e: every shortcut works; focus returns to the row after the drawer closes | frontend |
| 3.6 | Bulk actions with preview and 30-second undo, for assign and note only | Undo restores the exact prior state; audit log records both actions | backend [APPROVAL] if it touches write-offs (it must not) |

## Week 4 (6–12 Jan): deterministic demo, pilot-ready build

| PR | What | Acceptance | Owner |
|---|---|---|---|
| 4.1 | Deterministic demo: fixed clock (13 Dec 2026, 09:41 SGT), fixed seed, recorded chain reads only, no outbound network | Two fresh runs produce byte-identical evidence-pack hashes; the run fails if any outbound request is attempted | backend |
| 4.2 | Demo script walks screens A → C → B with keyboard only | Playwright runs the script with no mouse events; video recorded | qa |
| 4.3 | Deletion proof: show `retention_runs` to Admins; schedule retention in the production worker | A production `retention_runs` row exists (founder confirms); until then, copy says "scheduled on staging" | devops |
| 4.4 | Claims pass over the website, deck and in-app copy, against STEP0_AUDIT §4 | Every remaining claim is VERIFIED with a file or link | research |
| 4.5 | Pilot-ready checklist: backups and restore tested, secret scan clean, dependency audit clean, error pages, uptime check, runbook | Checklist in `docs/OPERATIONS.md` with dates and who checked | devops |

## The last milestone: what "done" means on 12 Jan

**Deterministic, accessible demo.**
- [ ] Two clean runs give the same screens, numbers and pack hashes.
- [ ] No network calls during the demo; recorded chain reads only.
- [ ] axe: 0 violations on every demo page at 1280 and 390 px, light and dark.
- [ ] Every token pair passes 4.5:1 (text) or 3:1 (UI); CI enforces it.
- [ ] The whole script runs by keyboard alone; focus is always visible.
- [ ] Every screen says "Sample · fictional data".

**Pilot-ready build.**
- [ ] #265–#277 and this series merged (founder), CI green on `v1/integrated`.
- [ ] No claim in the product, site or deck that STEP0_AUDIT §4 marks as an ASSUMPTION.
- [ ] Retention runs in production, with proof the Admin can see.
- [ ] Sample-company build cannot get stuck silently.
- [ ] Root error pages; no stack traces shown to users.
- [ ] The posting rules are signed by the founder; accounting treatment reviewed by an accountant **[ACCOUNTANT]**.
- [ ] Whether Clearline needs any licence or registration in Singapore reviewed by a lawyer **[LAWYER]**.

## Not in these 30 days

- Fellegi–Sunter scoring, calibration and any change to what auto-matches (THEORY §3, §5). This needs labelled data first and is [APPROVAL].
- Candidate-combination view for batch matching (THEORY §4). The design is in THEORY; the build comes after the pilot starts.
- "What was known when" as a true as-of replay. The top bar shows the data timestamp; replaying the past needs event sourcing.
- QuickBooks posting, a hosted KMS, more chains.

## Risks

| Risk | Effect | Mitigation |
|---|---|---|
| D1 not made: #265–#270 stay open | Week 1 PRs conflict with them | Branch Week 1 from #271's head; rebase later |
| Holidays (25 Dec, 1 Jan) and founder availability | Merges slip | Week 4 has slack; drop 3.6 first |
| Ledger UI behind a flag drifts from the old UI | Two UIs to test | Retire the old pages in the first week after the pilot starts |
| Citations unverified (hosts blocked here) | A wrong date or title in THEORY | Verify from an unrestricted network before anything is published |
