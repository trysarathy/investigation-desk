# Ready by Sunday (updated Sat 19 Dec 2026, 17:30 SGT)

**Status: build complete, waiting for your merge clicks.** All 12 steps are built. Steps 1–11 are merged into `v1/integrated`; Step 12's built parts are merged too (#339–#346), and the last nine follow-ups (#347–#355) are open, green and stacked in merge order (below). What is left of Step 12 is yours (timed user tests) or cut to `docs/LATER.md` (visual snapshots). The scheduled build run keeps this file current until Sun 20 Dec 20:00 SGT. Numbers below say how they were measured. Nothing here is live: promoting `v1/integrated` to `main` is your click, and the steps for it are at the end.

## What works (built, tested, merged into `v1/integrated`)

Every Step PR #301–#346 was merged into `v1/integrated` on 18 Dec between 15:46 and 16:47 SGT, each with its GitHub checks green; #338 was merged into the site branch. GitHub does not re-run CI on `v1/integrated` itself after a merge, so the merged head (`249ed8ba`) was re-checked locally on 18 Dec 17:00–17:30 SGT: `npm ci`, `tsc --noEmit` clean, `vitest run` 3,990 passed / 57 skipped / 0 failed (272 files), the pilot test build green, and the merchant browser suite on PostgreSQL 16 the same way the merchant-e2e CI job runs it: 59 passed, 7 skipped (opt-in suites such as trade finance), 0 failed in 11.6 min, desktop and phone, including the whole-close test, axe on every merchant page, overflow at 390/1280/1440 px and the §12 performance budgets.

| Step | PRs | How it was tested |
|---|---|---|
| 3 Matching engine v2 (merged) | #301 → #305 | Unit tests; 5,000-payment, 50-customer synthetic benchmark: 0 false auto-closes, 0 wrong attachments (`docs/MATCHING_EVALS.md` §12, synthetic data, Wilson intervals) |
| 4 Accounting layer (merged) | #304, #306 | Every proposed journal on the synthetic month balances; all ten §7 cases covered. Real posting stays off (F2); `docs/POSTING_RULES.md` waits for accountant sign-off |
| 5 Design system (merged) | #307 → #313 | Azure tokens app-wide, no greens (palette lint), components on `/components`, checked at 1280 and 390 px |
| 6 WOW 1 onboarding | #314 → #316 | Wallet detection tests; First close page streams real run events |
| 7 WOW 3 evidence, Payments, Close cockpit | #317 → #319 | Tests listed in each PR and in PROGRESS.md row 7; the cockpit is also in #339's browser flow |
| 8 WOW 4 exceptions and approvals | #320 → #323 | Inbox by type, suggested fixes with balanced previews, keyboard approve/reject, bulk re-assign with undo |
| 9 WOW 5 certificate and evidence | #324 → #330, #333 | Certificate verdict, signed pack with `certificate.json`, reproducible digest; 5,000-payment month renders PDF/JSON/CSV in under 10 s |
| 10 Batches, Connect, Admin | #331, #332, #334, #335 | Tests listed in each PR and in PROGRESS.md row 10 |
| 11 Replay demo, nav, site | #336, #337 (app); #338 (site branch) | Replay tour 8 tests + 2 browser tests at desktop and phone |
| 12 Whole flow in the browser | #339 | `close-flow.spec.ts`: reconcile → Close cockpit → exception by type → payment → reject → version 2 approved by its hash → certificate PDF → signed pack → CSV; axe and overflow at 1440, 1280 and 390 px; 2/2 passed locally on PostgreSQL 16 |

## How to try it

- **Without installing anything:** once merged and deployed, open `/clearline/replay` (no login, synthetic month, banner on every step).
- **Locally, the whole close:** PostgreSQL 16, then `scripts/db/setup-local.sh clearline_e2e_merchant <owner-pw> <runtime-pw> <jobs-pw> <prov-pw>`, the test build and `npx playwright test -c playwright.merchant.config.ts close-flow.spec.ts` (exact build line at the top of `playwright.merchant.config.ts`). Add `--headed` to watch it.

## Honest known limits

- The replay demo and every benchmark use a **synthetic** month. A real-transfer replay needs F4 (the public address) and a chain data provider (`docs/LATER.md`).
- **No real Xero posting** (F2). Journals are previews and files until the posting rules are signed off.
- The v3 rail screens on `/payments` live on the file-based app, not the signed-in merchant app. They now have their own browser test (`tests/browser/payments-rail.spec.ts`, `playwright.payments.config.ts`, run in the clearline-browser CI job) on synthetic instructions with chain lookups off, so it never shows an on-chain proof; a run with real chain evidence still needs F4 and network access.
- **First close (paste wallets, live run) is on the public console, not inside the signed-in app.** Inside the pilot app an unscoped Admin lists each entity's receiving wallets in Setup (step 3, Bank accounts) and the chain check reads them as well as each order's deposit address (B41, once #349, #350 and #351 merge). A receipt to a listed wallet that no provider record explains waits for a person as an unattributed receipt; it is never matched automatically (B42). The Connect hub no longer links to the public page it cannot open (B35, LATER.md).
- Every merchant page now reads at 400% zoom (320 px wide, no horizontal page scroll; checked on the seeded demo, #341). High contrast (forced colours) is now checked too: every merchant page keeps a visible focus ring and the Close completeness bar keeps its fill (Chromium emulation; the bar and the clear-line dots vanished before the fix, B36). Real Windows High Contrast themes are not tested. The spec §12 speed budgets are now a test: Close cockpit 203 ms (budget 1.5 s), evidence view about 150 ms (budget 300 ms), exception-page keys under 30 ms (budget 100 ms), medians of 5 on a local build with the small seeded demo, not a production measurement. Screen-reader structure (one h1, landmarks, skip link, heading order, named tables and images) and 200% zoom are checked on every merchant page; nobody has yet used the app with a real screen reader.
- **No visual regression snapshots** (spec §12) yet: baselines must be made on the CI runner to be stable; cut to `docs/LATER.md` with what covers the risk meanwhile.
- **Auditor access: an Admin can end it and give an existing Auditor more months from the Evidence page, but cannot make a new Auditor yet.** The first grant for a new person is done by Clearline support (`grant-auditor`) until that lands (`docs/LATER.md`, B40, B43).
- **Timed first-time-user tests are not run yet.** The script is `docs/USER_TEST.md` (3 testers, under 5 minutes, no help); only you can run them.
- "Run on my data" on First close now has a per-visitor limit before any chain read (#355, B45: 10 runs an hour per signed-in account, 30 per network). The public customer preview still refuses it, because that preview cannot hold a session (B39); whether to serve it there is a deploy setting and yours. The demo company works everywhere.
- The `clearline-marketing` Vercel preview fails on every PR **and on `v1/integrated` itself**; it is not caused by the Step PRs. Which branch that project builds is a Vercel setting not visible from here.
- Done in Step 12 so far (#339): the whole-close browser test; every merchant page at 390/1280/1440 px with axe; load time (all 23 pages under 500 ms median, local build, small seeded demo); `npm audit --omit=dev` 0 critical, 0 high, 11 moderate; the 5,000-payment benchmark re-run on the whole stack, unchanged (`docs/MATCHING_EVALS.md` §13). First close in the browser (desktop and phone); it found that the customer preview blocked the demo button's endpoint, fixed in #339 (B33). The `/payments` rails in a browser at 1280 and 390 px with axe (stacked on #339): it found and fixed a 407 px page width at 390 px (the mapping picker), the full rail hidden from screen readers (B34) and table scroll areas a keyboard could not reach. After #339: wallets in Setup in the browser (#353), dark mode with axe on every merchant page (#354), the First close limit (#355).

## What only you can do

| Item | Why |
|---|---|
| F1 write-off band | Engine keeps today's policy until you answer |
| F2 + accountant sign-off of `docs/POSTING_RULES.md` | Before any real ledger write |
| F3 pricing copy | The site shows a placeholder |
| F4 public replay address | Set `CLEARLINE_REPLAY_ADDRESS`; until then the demo says synthetic |
| F5 worker hosting | Chain jobs stay on Vercel cron |
| Confirm `DATABASE_RETENTION_URL` on Vercel | Cannot be checked from here |
| Run the 3 timed first-time-user sessions (`docs/USER_TEST.md`) | WOW 1 acceptance needs real people |
| Site hero line (site branch, after #338) | The home page still carries the older payment-operations wording, and the site tests pin it |

## Putting `v1/integrated` live (your clicks, in this order)

`v1/integrated` is 1,029 commits ahead of `main`, counted with `git rev-list --count origin/main..origin/v1/integrated` on 18 Dec 17:00 SGT (886 before the Step stack was merged).

The whole open stack (tip #355, `14218d6d`) was re-checked locally on Sat 19 Dec 16:53–17:15 SGT: `npm ci`, `tsc --noEmit` clean, `vitest run` 3,994 passed / 57 skipped / 0 failed (273 files), `next build` green, `npm audit --omit=dev` 0 critical, 0 high, 11 moderate.

1. **Merge the ten open follow-up PRs into `v1/integrated`, in this order (#356 last, docs only, this file):** #347 (progress notes), #348 (Admin ends Auditor access), #349 (wallet list table), #350 (wallets in Setup), #351 (chain reader reads listed wallets), #352 (Admin gives an existing Auditor more months), #353 (browser test of wallets in Setup, test only), #354 (dark mode checked with axe on every merchant page, test only), #355 (First close "Run on my data" limited per visitor before any chain read), #356 (this file's final pass). Each is stacked on the one before; all GitHub checks green, no conflicts (checked 18 Dec 23:00 SGT, #354 added 19 Dec 14:20 SGT, #355 19 Dec 16:05 SGT; the `clearline-marketing` Vercel failure is the known one above). #348, #349 and #352 are approval-only (migrations 0113–0115 change database access). The earlier Step stack (#301–#346) and #338 are already merged.
2. **Write the site hero line** on the site branch `release/clearline-site-v2-20261113` (and update the site test that pins it) when you are ready.
3. **Open one PR `v1/integrated` → `main`** and review it by slice using the Step PRs above (the approach in `docs/release/MERGE_PLAN_V1.md`).
4. **Before merging it, walk `docs/release/GO_LIVE_CHECKLIST.md`** in Vercel and the database: `CLEARLINE_DEPLOY_ENV`, `DATABASE_RETENTION_URL`, `CLEARLINE_XERO_POSTING` unset (F2), `CLEARLINE_REPLAY_ADDRESS` only once F4 is decided.
5. **Merge to `main`**, watch the production deploy finish, then sign in, open the Close cockpit and `/clearline/replay` once on a laptop and once on a phone.
6. If anything is wrong, redeploy the previous production deployment from Vercel; nothing in this stack moves money or writes to a ledger.
