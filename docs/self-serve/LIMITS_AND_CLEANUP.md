# Self-serve workspaces: limits, suspension and inactivity clean-up

v1/self-serve part B. This applies **only to organisations with a `self_serve_orgs` row** (created by self sign-up,
`CLEARLINE_SELF_SIGNUP=1`). Organisations created by invitation, by the platform console or by the admin CLI, and
sample companies, have no such row: none of this touches them, whatever the flag says.

The limits and the clean-up follow the rows, not the flag: if self sign-up is switched off after workspaces were
created, those workspaces keep their limits and are still cleaned up. With the flag unset and no self-serve row,
everything behaves exactly as before (every check below returns at once).

Code: `drizzle/0102_self_serve_limits_cleanup.sql`, `src/lib/clearline/self-serve/limits.ts` (rules and wording),
`src/server/self-serve/workspace.ts` (members), `src/server/self-serve/cleanup.ts` (daily job),
`src/server/self-serve/platform.ts` (operators). Tests: `tests/control/self-serve-limits.test.ts`,
`tests/clearline/self-serve/limits.test.ts`.

## Limits

| Limit | Default | What counts |
|---|---|---|
| Uploads | 50 MB | The bytes of every upload that is not deleted (`uploads.byte_size`), plus every trade document (`trade_documents.byte_size`). |
| Payment rows | 20,000 | Rows that describe a payment, an order or a settlement, whichever path wrote them (file upload, provider API pull, scheduled pickup, ledger connection): `invoices`, `provider_payment_records`, `settlement_batch_lines`, `settlement_payment_lines`, `bank_lines`, `ledger_invoices`. |
| Members | 5 | Active memberships plus pending, unexpired invitations. |

**Not counted as payment rows:** chain transfers (Clearline reads them), reconciliation results, differences, notes,
approvals and the audit log. These follow from the rows above and are not something the workspace brings in.

The limits live on the workspace's `self_serve_orgs` row (`max_upload_bytes`, `max_payment_rows`, `max_members`).
A platform operator can raise them (see [OPERATOR.md](OPERATOR.md)). They can never go below the defaults. The ceilings
are 100 GB, 100,000,000 rows and 10,000 members.

### Where they are enforced

1. **In the database, whoever writes.** Triggers in 0102 enforce each limit:
   - `uploads` and `trade_documents`: BEFORE INSERT, per row.
   - The six payment tables: AFTER INSERT, once per statement, with the inserted rows. A statement that would pass the
     limit is refused whole, so an import either fits or is not imported at all.
   - `org_invitations`: BEFORE INSERT. Counts members, plus other pending invitations, plus this one.
   - `organization_memberships`: BEFORE INSERT, or when a membership is re-activated. Counts other members, plus pending
     invitations for other addresses, plus this one. An accepted invitation is the same person, so it is not counted
     twice.

   Each trigger takes a per-organisation advisory lock before counting, so two concurrent writes cannot both pass. The
   refusal is `workspace limit: <uploads|payment_rows|members> <limit>` (SQLSTATE 23514).
2. **In the server, earlier, with the same message.** The server checks before it does the work:
   - before storing an upload (`createUpload`);
   - before normalising a confirmed file (`normaliseUpload`);
   - before a members-page invitation (`inviteMemberByLink`).

   Every other path (provider pulls, pickups, ledger imports, the platform console's invitations, accepting an
   invitation) relies on the database. The database's refusal is turned into the same plain message by `errorResponse`
   (API routes) and `provisioningRefusal` (provisioning).

### What people see

The HTTP status is **409** with code `WORKSPACE_LIMIT_REACHED`. The messages are:

- "This workspace has reached its limit of 50 MB of uploads, so nothing was stored. Delete files you no longer need, or
  ask Clearline to raise it: …"
- "This workspace has reached its limit of 20,000 payment rows, so nothing was imported. Ask Clearline to raise it: …"
- "This workspace has reached its limit of 5 members (people with access plus pending invitations). Ask Clearline to
  raise it: …"

The "…" is `CLEARLINE_SUPPORT_EMAIL` when it is set to an address. Otherwise it is "reply to any Clearline email or
write to us through clearlineconnect.org".

**Settings → Workspace limits** (self-serve workspaces only) shows three meters, one each for Uploads, Payment rows and
Members (with pending invitations). Each meter has:

- the numbers in words ("12.3 MB of 50 MB used (25%)");
- a bar, hidden from assistive technology;
- the state in words: "Within the limit", "Near the limit (80% or more)" or "Limit reached".

Colour is never the only signal. The "near" bar is also striped. Members read their own workspace's figures through
`self_serve_my_workspace()`. Row-level security means they can never read another organisation's row or usage.

## Suspension

A platform operator can suspend a self-serve workspace (`suspended_at`).

- **Sign-in and reads still work.** Members can sign in, browse and download what is there (a download that records something new, such as an accounting export file, is a write and is refused). Every page shows "This workspace
  is suspended" with the reason to contact Clearline.
- **Writes are refused.** A statement trigger on every table with an `org_id` column refuses INSERT, UPDATE and DELETE
  while the transaction's organisation (`app.org_id`) is suspended. That covers 95 tables at 0102.
  - The refusal is 403 `WORKSPACE_SUSPENDED`: "This workspace is suspended, so nothing can be changed. You can still sign
    in and read your data. To ask why or to have it restored, contact Clearline: …"
  - The guard skips `audit_events`, so exports and refusals are still recorded. It also skips the self-serve bookkeeping
    tables.
  - New memberships and invitations are refused too, by the member triggers.
- **The scheduler skips it.** It does not enqueue scheduled jobs for the workspace (`self_serve_org_paused`, on the jobs
  login). A job that was already queued when the workspace was suspended fails on the write guard, under the worker's normal retry and failure handling.
- **The inactivity clean-up ignores it.** A suspended workspace is never warned or deleted for inactivity, because the
  operator suspended it on purpose and decides what happens to it.
- **Unsuspending restarts the clock.** `last_active_at` becomes now and any warning is cleared. The workspace is never
  deleted for inactivity that happened while it was suspended.

## Inactivity

`last_active_at` is the last time any member used the workspace: a page, or an API request with a session.

- **Where it is recorded.** `noteActivity(ctx)` is called in `pageContext` (`src/server/control-page.ts`) and
  `tenantFrom` (`src/server/control-http.ts`), right after the session is checked. It is not in `src/server/auth.ts`.
- **How often.** At most once an hour per organisation, in each process (an in-memory throttle), and again in the
  database. `self_serve_touch()` writes only if the last write is over an hour old, the UTC day changed or a warning is
  out. Sign-in is covered because the first page after sign-in counts.
- **It never blocks a request.** An error is logged (`self_serve_touch_failed`) and the next request tries again.
- **What it also records.** Each touch adds one `self_serve_activity_days` row per UTC day. These rows feed the
  operator's "active workspaces per day" count.

### The daily job

The daily job is `runSelfServeCleanup` in `src/server/self-serve/cleanup.ts`. It runs on the **owner** login, as part of
the daily `npm run jobs:retention` process (after the retention pass). It can also be run on its own:

```
npm run control:admin -- self-serve-cleanup [--dry-run] [--as-of 2026-12-04T03:00:00Z]
```

It reads only `self_serve_orgs` rows. Each pass does three things:

1. **Warn after 30 days.** This applies to a workspace that is not deleted, not suspended and not yet warned, with
   `last_active_at` at least 30 days ago. The job:
   - sets `inactivity_warned_at`;
   - writes the audit event `self_serve_inactivity_warned`;
   - if this deployment sends email (`CLEARLINE_EMAIL_SENDER=outbox` or Resend), emails **each Admin once**: "This
     workspace will be deleted on {date} because nobody has signed in for 30 days. Sign in or contact us to keep it."

   Every page then shows the same text as a banner, until a member's visit clears it.
2. **Activity clears the warning.** The first member visit after the warning sets `last_active_at`, clears the warning
   and writes the audit event `self_serve_inactivity_cleared`. On that visit the banner says "Workspace kept": nobody had
   signed in for 30 days, the workspace was going to be deleted on {date}, and this sign-in has kept it. The member is
   never shown a warning that their own visit has just made untrue.
3. **Delete at 45 days.** The deletion date is the later of `last_active_at + 45 days` and `inactivity_warned_at + 15
   days`. If the job ran late, there are always at least 15 days between the warning and the deletion. For a warned
   workspace that is not suspended and whose date has come, the job:
   - sets `deleted_at`, `deleted_by = null` (the clean-up) and `deleted_reason = 'inactive'`;
   - ends the memberships and revokes the pending invitations;
   - writes the audit event `self_serve_deleted`;
   - erases the data in the same pass (see below).

Each update re-checks its condition in SQL, so a sign-in between the job's read and its write always wins.

**Idempotent.** A second pass the same day changes nothing. `--dry-run` (`dryRun: true`) changes nothing and reports
what a pass would do. `now` is an explicit parameter, which the tests use; `--as-of` sets it from the command line.
The result line holds counts only: `warned`, `emailed`, `emailsSkipped`, `markedDeleted`, `erased` and
`suspendedSkipped`. Organisations appear only as SHA-256 digests of their ids, never as names.

### Erasure: what is kept

Erasure reuses the merchant deletion (`deleteMerchant`, `src/server/merchant-deletion.ts`) with a **tombstone**.

**Deleted:**
- every org-scoped row;
- the uploaded files;
- the people who belonged only to this workspace.

**Kept:**
- **Audit events and approvals**, in minimal form, in `retained_records` under a `merchant_deletions` receipt. They keep
  their normal retention.
- **The `organizations` row**, renamed "Deleted workspace" with slug `deleted-<hash>` and no theme. This keeps the
  foreign keys valid.
- **The `self_serve_orgs` row**: `deleted_at`, `deleted_by` (the operator, or null for the clean-up), `deleted_reason`
  (`inactive` or `operator`), the dates and the limits.
- **The owner's `users` row**, scrubbed: name "Deleted user", email `deleted-<hash>@deleted.invalid`, no image, no second
  factor and no sign-in date. It stays because of the `owner_user_id` foreign key. The owner's sessions, accounts and
  authenticators are deleted.
- **`self_serve_erasures`**: the receipt id, the time and the counts.
- **One final audit event**, `self_serve_erased`, in the organisation's log. It records who deleted the workspace (the
  operator's id, or the clean-up), why (`inactive` or `operator`), when it was deleted and erased, and the receipt id.

The workspace can never be used again:
- it has no members;
- new memberships and invitations are refused ("workspace deleted");
- every write in it is refused;
- the operator functions refuse to change it.

The residue scan of the deletion must find nothing beyond the tombstone, or the deletion rolls back.

## Who can do what

| Action | Who | How |
|---|---|---|
| See own workspace's limits and usage | Any active member | `self_serve_my_workspace()` (runtime) |
| Record activity | The signed-in member's request | `self_serve_touch()` (runtime) |
| List, raise limits, suspend, delete, daily counts | Platform operators only | `prov_selfserve_*` (provisioning login only; each re-checks the operator and audits) |
| Warn, delete for inactivity, erase | The daily job | owner login |
| Skip paused workspaces when scheduling | The job worker | `self_serve_org_paused()` (jobs login) |

## Environment variables

- `CLEARLINE_SELF_SIGNUP=1`: self sign-up is on (another branch). Here it only decides whether the console's Sign-ups
  section is shown when no self-serve workspace exists yet.
- `CLEARLINE_SUPPORT_EMAIL`: the address named in limit and suspension messages (optional).
- `CLEARLINE_EMAIL_SENDER` / `RESEND_API_KEY`: whether the inactivity warning is emailed. If neither is set, the warning
  is shown in the app only, and the job counts the Admins it could not email (`emailsSkipped`).
- `CLEARLINE_ORIGIN`: when set, the warning email includes the sign-in link.
