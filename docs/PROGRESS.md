# Progress: master prompt v3 build order

Updated after every PR. "Done" means merged with CI green. Founder decisions (F1–F5) are in `docs/DECISIONS.md`; the founder answers them; this file only tracks what they block.

| Step | What | State | PRs |
|---|---|---|---|
| 1/12 | Stabilise | **Done** once #298 merges | #283, #284, #285, #288, #290, #298 (four embarrassments; #298 restores #291, which merged into a stale stacked branch), #265–#271 (six issues), #295 (critical Vite advisory, CI timeout) |
| 2/12 | Foundations: connector interface in code, canonical records, chain safety | **In progress** | #293 (design), #294 (freeze reader) |
| 3/12 | Matching engine v2, benchmark, `MATCHING_EVALS.md` | Started | #292 (synthetic timed run) |
| 4/12 | Accounting layer, `POSTING_RULES.md` flagged for sign-off | Not started | |
| 5/12 | Design system and Storybook | Not started | |
| 6/12 | WOW 1: onboarding | Not started | |
| 7/12 | WOW 3: evidence view, Payments table, Close cockpit | Not started | |
| 8/12 | WOW 4: exceptions inbox and approvals | Not started | |
| 9/12 | WOW 5: certificate, evidence pack, auditor links | Not started | |
| 10/12 | Batch view, Connect, Admin | Not started | |
| 11/12 | Public replay demo and marketing site | **Blocked on F4** for the public address | |
| 12/12 | Full benchmark, timed user tests, performance, security | Not started | |

## Step 1: Stabilise (done 17 Dec 2026)
- CI: 14/14 green on every v3 PR after #295. Main causes fixed: a critical Vite advisory (GHSA-p4f5-76q4-ffq7) and the control-db job hitting its 15-minute limit with all 901 tests passed.
- Four embarrassments: all fixed and merged. Xero posting gated (#284, #290), `/verify` link (#283), 90-day deletion cron (#285), sample company built on the server (#288). The service-account change (#291) did not reach `v1/integrated` and is restored by #298.
- Six test-month issues: all merged (#265–#270).
- Still open, needs the founder: confirm `DATABASE_RETENTION_URL` is set on Vercel. It cannot be checked from here.

## Blocked
| What | Waiting on |
|---|---|
| Real-transfer replay benchmark and public replay demo | F4, plus network access to a chain data provider |
| Changing the write-off band | F1 |
| Any real Xero posting | F2, plus accountant sign-off of `POSTING_RULES.md` |
| Marketing-site pricing copy | F3 |
| Moving chain jobs off Vercel cron | F5 |
