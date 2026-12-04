# Platform console: Sign-ups (operators)

v1/self-serve part B. The **Sign-ups** section of `/control/platform` lists the workspaces people created themselves
(self-serve organisations) and lets a platform operator raise their limits, suspend or unsuspend them, and delete them.
For what the limits, suspension and clean-up mean, see [LIMITS_AND_CLEANUP.md](LIMITS_AND_CLEANUP.md).

## Who sees it

- **The platform console itself** needs `CLEARLINE_PLATFORM_CONSOLE=1` and a `platform_operators` row (granted with
  `npm run control:admin -- grant-platform-operator <email>`). Anyone else gets the not-found page.
- **The Sign-ups section** is shown when self sign-up is on (`CLEARLINE_SELF_SIGNUP=1`) or when any self-serve workspace
  exists. With the flag unset and no self-serve workspace, the console looks exactly as before.
- **What the operator sees** of each workspace: its name, owner email, country, dates, usage counts and status. Never its
  data.

## The table

| Column | Meaning |
|---|---|
| Organisation | Name and code (slug). After erasure: "Deleted workspace". |
| Owner | The email of the person who signed up; "erased" after erasure. |
| Country | As given at sign-up. |
| Created | Sign-up date. |
| Last active | The last day any member used the workspace. |
| Usage / limits | MB, payment rows and members (with pending invitations) against the limits; "(near)" at 80%, "(full)" at the limit. |
| Status | **Active**, **Warned (inactive)** with the deletion date, **Suspended**, or **Deleted** (by an operator or for inactivity; erased or erasure pending). |

Below the table is a **Last 30 days** table with one row per UTC day: sign-ups that day, and active workspaces that day
(workspaces any member used). A deleted workspace's activity days are erased with it.

## Actions

Each workspace has a **Manage** panel. Every action is:
- checked on the server (same origin, a signed-in platform operator);
- run through a `prov_selfserve_*` function that checks the operator again;
- audited in the workspace's own log (the summary ends in "(platform console)", with the operator's user id).

### Raise limits

The panel has three numbers: uploads in MB (50 to 102,400), payment rows (20,000 to 100,000,000) and members (5 to
10,000). A limit can never be set below the default. Lowering a raised limit below the current usage is allowed; new
writes are then refused until usage is under the limit again.

- **Records:** `limits_raised_by`, `limits_raised_at`.
- **Audit:** `self_serve_limits_changed`, with the new and the previous limits.

### Suspend / unsuspend

**Suspend:**
- members can still sign in and read their data (a download that records something new, such as an accounting export file, is refused);
- every change, upload, import and invitation is refused, and every page says the workspace is suspended;
- scheduled jobs and the inactivity clean-up skip it.

**Unsuspend:** the inactivity clock restarts from today.

- **Audit:** `self_serve_suspended` and `self_serve_unsuspended`.

### Delete

To confirm, type the workspace's exact name. The button stays disabled until the name matches, and the database checks
it again. From that moment the workspace is unusable: memberships end, pending invitations are revoked, every write is
refused, and it leaves the console's other lists and the "Invite a person" picker.

The data is **erased by the next run of the daily clean-up**, on the owner login (`npm run jobs:retention`, or
`npm run control:admin -- self-serve-cleanup`). To erase it at once, run the admin command after deleting.

- **Kept after erasure:** the tombstone and the minimal audit record. See LIMITS_AND_CLEANUP.md.
- **Audit:** `self_serve_deleted` when the operator deletes; `self_serve_erased` when the data is erased. Both record who
  (the operator), what, when and why (`operator`).

Deletion cannot be undone.

## Daily operations

- **Schedule the clean-up.** Run `npm run jobs:retention` (DATABASE_OWNER_URL, the schema owner) as a long-running
  process, or schedule `npm run control:admin -- self-serve-cleanup` once a day. To preview a pass, use `--dry-run`; to
  run it as of another moment, use `--as-of <ISO time>`.
- **The output** is one JSON line per pass, with counts only.
- **Warning emails** go out only when this deployment sends email (`CLEARLINE_EMAIL_SENDER=outbox` or `RESEND_API_KEY`).
  Otherwise the warning is in-app only, and `emailsSkipped` counts the Admins who were not emailed.
- **Limit and suspension messages** name `CLEARLINE_SUPPORT_EMAIL` when it is set.

## The functions (drizzle/0102)

All of these are SECURITY DEFINER, with EXECUTE for `clearline_provisioning` only and revoked from PUBLIC. Each calls
`prov_require_platform_operator()`.

| Function | Does |
|---|---|
| `prov_selfserve_orgs()` | Every self-serve workspace with owner email (null once erased), dates, limits, usage and erasure date. |
| `prov_selfserve_set_limits(org, bytes, rows, members)` | New limits (range-checked); audited. |
| `prov_selfserve_set_suspended(org, boolean)` | Suspend or unsuspend; audited. |
| `prov_selfserve_delete(org, typed_name)` | Mark deleted (`deleted_reason = 'operator'`), end memberships, revoke invitations; audited. |
| `prov_selfserve_daily(days)` | Sign-ups and active workspaces per UTC day (1–366 days). |

The internal helper `prov_selfserve_audit` is not executable by any login.
