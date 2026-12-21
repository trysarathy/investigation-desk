# Running the pilot: what is live, how you hear about problems, how to recover

Labels: **[VERIFIED]** checked on the date shown; **[ASSUMPTION]** reasoned, not tested. Written 2026-12-08.
The older hosting documents in this folder (BACKUPS.md, HOSTING_PROPOSAL.md) were written before hosting was chosen;
this page describes what actually runs today.

## What is live

| Part | Where | Notes |
|---|---|---|
| App | Vercel project `clearline-app`, https://app.clearlineconnect.org, Pro plan | Deploys when a PR is merged into `v1/integrated`. **[VERIFIED 2026-12-08]** |
| Database | Neon project `neon-citrine-magnet`, database `clearline` | The build (`scripts/deploy/hosted-build.ts`) applies migrations as `clearline_owner` before the new version goes live. **[VERIFIED in code]** |
| Chain checks | Vercel Cron, every minute, `/api/control/cron/chain-checks` | Needs `CRON_SECRET` (16+ characters) and `CLEARLINE_CHAIN_LIVE=1`; refuses anything without the secret (401). **[VERIFIED 2026-12-08: 401 without it]** |
| Signed webhooks (v4 M5) | The same call as chain checks, after them, on its own 9 seconds | Also needs `CLEARLINE_KMS_KEYS` to add an endpoint. Up to 20 at a time for each organisation; what does not fit waits for the next minute. |
| Tron reads | `TRONGRID_API_KEY` or `CLEARLINE_CHAIN_TRON_RPC_URL_1` | Without it, Tron payments say "not set up". |
| Ethereum reads | `ETHEREUM_RPC_URL` (Alchemy) | A free key may time out on addresses with a long history; those checks fail with a clear message. |

## How you hear that something is wrong

1. **The live site is down or its security headers changed:** `.github/workflows/uptime.yml` runs the read-only smoke test
   (14 checks) every hour. When a scheduled run fails, GitHub e-mails the account that last changed the schedule.
   Run it by hand: GitHub → Actions → uptime → Run workflow. **[VERIFIED: 14/14 passed against production on 2026-12-08]**
2. **A deploy failed:** Vercel e-mails the project owner about failed production deployments (Vercel → Settings →
   Notifications to check). **[ASSUMPTION: default Vercel notification settings]**
3. **Chain checks keep failing:** they appear as exceptions with a plain-English reason ("Chain data unavailable…") on
   the Exceptions page, and in Vercel's logs as `chain_checks_cron_failed`. There is no e-mail for this yet.

## If the app is down

1. Vercel → `clearline-app` → Deployments. If the newest deployment broke it, open the previous good one and choose
   **Promote to Production** (instant rollback; the database is not rolled back).
2. A migration is never reversed by a rollback. Migrations here are add-only (new tables and columns), so the previous
   app version keeps working against the newer database. **[VERIFIED: the `migrations` CI check enforces add-only]**
3. Tell pilot customers by e-mail what happened, what data (if any) was affected, and when it was fixed.
   See docs/runbooks/INCIDENT_RESPONSE.md for the longer version.

## Backups and restore (Neon)

- Neon keeps a rolling **history window** you can restore any moment from, in seconds:
  **6 hours on the Free plan** (capped at 1 GB of changes), up to 7 days on Launch, up to 30 days on Scale.
  Source: https://neon.com/docs/introduction/history-window (read 2026-12-08).
- **Check which Neon plan `neon-citrine-magnet` is on.** On Free, a mistake noticed the next morning is already
  outside the window. Before a real pilot customer's data arrives, either move to Launch and set the window to 7 days
  (billed at $0.20 per GB-month of change history; small at pilot size **[ASSUMPTION]**), or take a manual snapshot
  before every release (Free includes 1 snapshot).
- **Restore:** Neon Console → the project → Restore → pick the time. Use "Time Travel" to query the past first, and
  keep the current state under another name so nothing is lost. Then redeploy the app.

## Before each release

1. The PR's checks are green (the two long-broken ones were fixed in #256).
2. Merge into `v1/integrated`; watch the Vercel deployment finish.
3. Run the uptime workflow by hand, then sign in and open Payments.
