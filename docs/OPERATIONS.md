# Operations: backups, restore and "the app is down"

Written 2026-12-08 for the first pilot customer. This describes what is **actually running today** on
`https://app.clearlineconnect.org`, not the older DigitalOcean proposal in `docs/ops/BACKUPS.md` and
`docs/ops/DEPLOY_AND_ROLLBACK.md` (those describe a hosting plan that was not adopted).

Labels: **[VERIFIED]** checked from this repository or the live site on 2026-12-08; **[FROM NEON DOCS]** taken from
Neon's documentation (links at the end); **[NOT CHECKED]** I could not see it from here, so the founder must confirm it
in the Vercel or Neon dashboard.

## 1. What runs where

| Part | Where | Status |
|---|---|---|
| Web app and API (Next.js) | Vercel project `clearline-app`, domain `app.clearlineconnect.org` | [VERIFIED] the site answers with `server: Vercel` |
| Database | Neon project `neon-citrine-magnet`, database `clearline`, added through Vercel's Neon integration (`CLEARLINE_DB_FROM_NEON=1`, `src/server/db/neon-logins.ts`) | [VERIFIED] in code; the plan is [NOT CHECKED] |
| Chain-check worker | Vercel Cron, every minute, `GET /api/control/cron/chain-checks` (`vercel.json`), protected by `CRON_SECRET` | [VERIFIED] the route answers 401 without the secret |
| E-mail | the app's existing mailer (`src/server/email`) | as configured in Vercel env vars [NOT CHECKED] |

## 2. How backups work today

**Honest summary: the only backup is Neon's built-in change history ("restore window"). Nothing else is set up.**

- **Neon restore window.** Neon keeps a history of every change to a branch and can restore it to any moment inside
  the window [FROM NEON DOCS]:

  | Neon plan | Maximum restore window | Default for a new project | Cost |
  |---|---|---|---|
  | Free | 6 hours, capped at 1 GB of change history | 6 hours | included |
  | Launch | up to 7 days | 1 day | change history billed per GB-month |
  | Scale | up to 30 days | 1 day | change history billed per GB-month |

  The window is set per project (Neon console → project **Settings**) and applies to all its branches. Neon itself
  recommends at least 7 days for production.

- **Which plan are we on?** [NOT CHECKED]. The database was created through the Vercel Marketplace, so the Neon plan
  and its bill live in **Vercel → Storage → the Neon database → Settings / Plan**, not in a separate Neon account.
  **If it is the Free plan, we can only undo the last 6 hours.** A mistake noticed the next morning cannot be undone.
  Moving to Launch and setting the window to 7 days costs money, so it is the founder's decision. I have not changed it.

- **Not set up (gaps):**
  - **No second, independent copy.** `scripts/ops/backup.sh` (a nightly `pg_dump`) exists but is **not scheduled
    anywhere**: Vercel cannot run it and no GitHub workflow runs it. If the Neon project were deleted, the restore
    window would go with it.
  - **No restore has ever been practised on Neon.** `docs/ops/RESTORE_DRILL.md` was run against a local PostgreSQL,
    not against Neon.
  - **No backup alert.** The `backup_failure` alert in `src/server/ops/alerts.ts` reads a status file that nothing
    writes on Vercel.
  - Uploaded files: where they live depends on the `CLEARLINE_UPLOAD_STORE` env var in Vercel [NOT CHECKED].
    With `postgres` they are in the `upload_blobs` table and covered by the same restore window. With `s3` they are
    in a bucket that a Neon restore does **not** touch. With `local` (the code default), uploads on Vercel would be
    written to a temporary disk and lost: check this setting.

  Suggested next steps (each is a founder decision, some cost money): confirm the plan; set the window to 7 days;
  add a weekly `pg_dump` from a GitHub Actions job to encrypted storage you control; do one practice restore to a
  child branch and write down how long it took.

## 3. How to restore the database

A restore **overwrites** the branch's data from that moment on. Everything written after the restore point is lost.
So first decide, with a second person if you can, that restoring is worth losing that work.

1. **Stop writes.** In Vercel, pause the cron (Project → Settings → Cron Jobs → disable) so the chain-check worker stops.
   Tell the pilot customer the app is briefly read-only or down.
2. **Pick the time.** The moment just before the damage, in UTC. Check it in the app's audit log or the Vercel logs.
3. **Try it on a copy first** (safe, recommended). Neon console → Branches → **Create branch** from `main` at that
   timestamp. Connect with `psql` and check the data looks right (for example
   `select count(*) from invoices; select max(created_at) from audit_events;`).
4. **Restore the real branch.** Neon console → select the project and the `main` branch → **Backup & Restore** →
   **Restore from history** → choose the timestamp → confirm [FROM NEON DOCS]. Neon keeps the state from just before
   the restore as an automatic backup branch named like `main_old_<timestamp>`, so the restore itself can be undone.
   CLI equivalent: `neon branches restore main ^self@<timestamp> --preserve-under-name main_before_restore`.
5. **Check** `https://app.clearlineconnect.org/control/sign-in` loads, sign in, open the payments page.
   Run `scripts/deploy/smoke.sh https://app.clearlineconnect.org --expect-https`.
6. **Re-enable the cron** in Vercel.
7. **Write it down**: what happened, the restore time, what data was lost, who you told.

The connection strings do not change on an in-place restore, so no Vercel env var needs to change.

## 4. If the app is down

1. **Is it us or them?**
   - Run `scripts/deploy/smoke.sh https://app.clearlineconnect.org --expect-https` (or just open the sign-in page).
   - Vercel status: https://www.vercel-status.com · Neon status: https://neonstatus.com
2. **A bad deploy?** Vercel → Deployments → open the last good one → **Promote to Production** (or **Instant
   Rollback**). This changes no data. Then fix the code in a PR.
3. **Database unreachable?** Check Neon status and the Vercel → Storage page for limits. On the Free plan the
   database can hit its monthly compute or storage limit and stop answering [FROM NEON DOCS: Free has fixed limits].
4. **Errors but the site is up?** Vercel → Logs, filter by level Error. Look for `api_unexpected_error` and
   `chain_checks_cron_failed`.
5. **Tell the pilot customer** what is affected and when you will update them. The founder approves every customer
   message (`docs/runbooks/INCIDENT_RESPONSE.md`).

## 5. Who to contact

| For | Who | How |
|---|---|---|
| Any incident, any customer message | Founder (Aashmiin Kaur) | the only on-call today; there is no second person or rota yet [gap] |
| Database (Neon) | Neon support | Free plan: community only (Neon Discord, docs, the in-console Neon Agent). Support tickets need a paid plan [FROM NEON DOCS] |
| Hosting, billing of the Neon integration (Vercel) | Vercel support | vercel.com/help. The level of support depends on the Vercel plan [NOT CHECKED] |
| Xero integration | Xero developer support | developer.xero.com, only for API problems |

## 6. Sources

- Neon plans and restore window: https://neon.com/docs/introduction/plans, https://neon.com/docs/introduction/restore-window
- Neon instant restore (console steps, backup branch, CLI): https://neon.com/docs/postgres/backup-restore/branch-restore
- Neon backups: https://neon.com/docs/postgres/backup-restore/backups
- Neon support: https://neon.com/docs/introduction/support
- Neon on the Vercel Marketplace (billing through Vercel): https://vercel.com/marketplace/neon

These Neon pages were read through a search tool on 2026-12-08, not opened directly (this environment cannot reach
neon.com). Check the plan table against the live page before relying on it.
