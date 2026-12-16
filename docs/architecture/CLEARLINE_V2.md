# Clearline architecture, v2 (14 Dec 2026)

Master prompt v2, "First output", item 3: the architecture diagram and the reasons behind it. Written against `origin/v1/integrated` at 8e99dd0 and checked in the code with `git show` and `git grep`. `docs/ARCHITECTURE.md` describes the system before the database (JSON files, one process). Its §1 is out of date, and this file replaces it for the current system.

Labels: **VERIFIED** means read in the code at that revision. **ASSUMPTION** means not checked, or a design intent. **NOT BUILT** means the code has an interface or a plan but nothing runs. Pending PRs from this series are named as pending, not as built.

## 1. The picture

```mermaid
flowchart TB
  subgraph People
    FIN["Finance, Payment Ops, Approver, Auditor<br/>(browser)"]
    PAYER["Payer<br/>/pay/[publicId]"]
    REV["Reviewer of an evidence pack<br/>/control/verify"]
  end

  subgraph Web["Next.js 15 web app (one codebase)"]
    MW["middleware: nonce CSP, same-origin check"]
    UI["/control/merchant/* screens<br/>Close · Payments · Exceptions · Batches · Evidence · Connect · Admin"]
    API["/api/control/* route handlers<br/>auth (better-auth) · roles · rate limit"]
    CRON["Vercel crons<br/>chain-checks (every minute)<br/>retention (daily, pending PR)"]
  end

  subgraph Worker["Job worker (DigitalOcean) · clearline_jobs login"]
    Q["job queue<br/>SKIP LOCKED claims · 15 min lease · backoff · dead letter"]
    H["handlers: reconcile · revaluation · pickup · retention"]
    SEAL["daily Merkle roots · heartbeat · alert rules"]
  end

  subgraph Engine["Pure engine (no clock, no network)"]
    ING["ingest + normalise<br/>provider export · settlement report · orders/invoices<br/>bank: BAI2, camt.053/054, MT940/942"]
    MATCH["match + reconcile<br/>rule ids, canonical order, content hashes"]
    PACK["evidence pack<br/>manifest hashes · Ed25519 signature · Merkle proofs"]
  end

  subgraph Chains["Chain readers (read-only)"]
    TRON["TRON (USDT)"]
    ETH["Ethereum (USDC, USDT)"]
    L2["Polygon · Base · Arbitrum · Solana (USDC)<br/>(off unless switched on)"]
  end

  subgraph Data["Postgres 16 · Drizzle · RLS on app.org_id"]
    T["tenant tables<br/>uploads · payments · matches · exceptions"]
    RUNS["reconciliation_runs<br/>rule_set_version · input_manifest · engine_version"]
    AUD["audit_events<br/>append-only, SHA-256 hash chain per org"]
    BLOB["upload files: Postgres or S3-compatible<br/>AES-256-GCM sealed"]
    KEYS["org data keys<br/>local KMS (env master keys)"]
  end

  XERO["Xero (OAuth)<br/>posting off unless CLEARLINE_XERO_POSTING=1 (pending PR)"]

  FIN --> MW --> UI --> API
  PAYER --> API
  REV --> API
  API --> T
  API --> Q
  CRON --> API
  Q --> H --> ING --> MATCH --> PACK
  H --> Chains
  API --> Chains
  MATCH --> RUNS
  H --> T
  API --> AUD
  H --> AUD
  ING --> BLOB
  API -. "approved journal only" .-> XERO
  KEYS --> BLOB
  KEYS --> XERO
```

Text version, for readers without a Mermaid renderer: a person uses the web app. Requests pass the middleware (content security policy, same-origin check) and the route handlers (sign-in, role check, rate limit). The handlers read and write Postgres, where row-level security limits every query to one organisation. Long work goes on a job queue that a separate worker drains. The worker runs the pure engine: it ingests uploads, reads the chains, matches and reconciles, and builds evidence packs. Every run records which rules, inputs and engine version produced it. Every action lands in an append-only, hash-chained audit log. Xero is reached only for an approved journal, and only when the server allows posting.

## 2. Layers and why they are split this way

| Layer | Where | Why | Status |
|---|---|---|---|
| Web app | `src/app`, `src/server/control-http.ts` | One codebase for screens and APIs keeps the authorisation check in one place | **VERIFIED** |
| Worker | `scripts/jobs/worker.ts`, `src/server/jobs.ts`, `src/server/job-handlers.ts` | Reconciliation and chain reads take minutes. A request must not hold them, and a crash must not lose them. Claims use `SKIP LOCKED`, so two workers never take the same job, and a lease lets a dead worker's job be picked up again. | **VERIFIED** on DigitalOcean. **ASSUMPTION**: how reconcile jobs run on Vercel, which has no worker process, is not settled. |
| Engine | `src/lib/clearline/merchant/match.ts`, `src/lib/clearline/merchant/reconcile.ts` | Pure functions with no clock and no network. The same inputs give the same outputs, which is what makes a run reproducible and a demo deterministic. | **VERIFIED** |
| Chain readers | `src/lib/clearline/merchant/chain/` | Read-only RPC methods only. Clearline never holds keys or moves money. | **VERIFIED** |
| Database | `drizzle/` (91 migrations), `src/server/tenant.ts:45` | Postgres row-level security is the second wall behind the role check. A bug in a route cannot read another organisation's rows. | **VERIFIED** |

## 3. Tenancy and roles

- Every tenant query runs in a transaction that sets `app.user_id` and `app.org_id` transaction-locally (`src/server/tenant.ts:45`). The policies in `drizzle/0001_security.sql` read those settings. **VERIFIED**
- Database logins are separate on purpose (**VERIFIED**):
  - `clearline_runtime`: the web app. It cannot bypass row-level security.
  - `clearline_jobs`: the worker. It reaches merchant data only through SECURITY DEFINER functions, and the worker refuses to start on any other login.
  - `clearline_provisioning`: creates organisations.
  - `clearline_owner`: bypasses row-level security. Used only for migrations and retention.
- On Vercel the logins are built from Neon's direct host and per-login passwords (`src/server/db/neon-logins.ts`). Neon's own owner URL is never used. **VERIFIED**
- App roles: admin, payment_ops, finance, approver, viewer, provider_admin, provider_ops and auditor, each mapped to named permissions (`src/server/authz.ts`). **VERIFIED**

## 4. Determinism and the run manifest

A reconciliation run stores `rule_set_version`, an `input_manifest` and `engine_version` (`src/server/merchant.ts`). The manifest holds a hash for each input part plus the upload and template versions. Each match record carries a `content_sha256`. So for any number on screen, Clearline can say which files, which rules and which code produced it, and re-running the same inputs gives the same hashes. **VERIFIED** for the storage. **ASSUMPTION**: byte-identical pack hashes across two fresh demo runs is not yet tested. It is PR 4.1 in the 30-day plan, and it needs a fixed clock and recorded chain reads.

Confidence is rule-based: each decision names its step and rule. There is no numeric score, and decision D4 keeps it that way until calibration (THEORY.md, pending in PR #280). **VERIFIED**

## 5. Evidence and verification

- An evidence pack is a ZIP (`src/server/integrity/pack.ts`) with three parts:
  - a manifest of SHA-256 hashes of every file
  - integrity data: signed daily Merkle roots and inclusion proofs into the audit chain
  - an Ed25519 signature over the manifest
- When `CLEARLINE_PACK_SIGNING_KEY` is unset, the pack says UNSIGNED. It never pretends to be signed.
- `/control/verify` and its API are public and stateless (`src/lib/clearline/integrity/verify.ts`). They recompute the hashes, the chain and the proofs, and check the signature against the published key. **VERIFIED**
- The audit log is append-only by trigger, the owner included, and hash-chained per organisation (`drizzle/0092_audit_hash_chain.sql`). Deliberate deletions, such as an erasure request, are recorded as erasures, so a gap in the chain is explained rather than silent. **VERIFIED**

Why: a bank's reviewer should be able to check a pack without trusting Clearline's servers, and should be able to see that the history was not edited.

## 6. Security: what is built and what is not

| Control | Status |
|---|---|
| Sign-in: email and password, TOTP, passkeys, optional Google | **VERIFIED** |
| SAML or enterprise SSO | **NOT BUILT** |
| Same-origin check on writes, nonce CSP | **VERIFIED** (`src/server/control-http.ts`) |
| Rate limiting, database-backed and HMAC-keyed | **VERIFIED** (`src/server/rate-limit.ts`) |
| Upload files sealed with AES-256-GCM | **VERIFIED** |
| Per-organisation data keys (envelope encryption) under a local key ring from environment master keys | **VERIFIED** (`src/server/crypto/kms.ts`) |
| A hosted KMS (cloud key service) | **NOT BUILT**: an interface only, never instantiated. Some docs read as if it exists; decision D5 removes that wording. |
| Xero tokens sealed under the org data key; fails closed without a key | **VERIFIED** (`src/server/ledger-token-cipher.ts`) |
| Bank account numbers encrypted | **NOT BUILT** and not needed today: only the last four digits are stored, in plain text |
| Secrets in a vault | **NOT BUILT**: environment variables only |

## 7. Retention and deletion

`runRetention` (`src/server/privacy/retention.ts`) runs on the owner login. It deletes uploads past their delete-after date (90 days by default), sweeps orphaned files, and records counts in `retention_runs`. **VERIFIED**

On DigitalOcean a scheduled job runs daily. On Vercel nothing ran it until the pending `feat/retention-cron` PR: a daily cron at 19:10 UTC, which refuses loudly without `DATABASE_RETENTION_URL`. That PR also adds a list of recent deletion runs that Admins see on Settings. **ASSUMPTION** until the founder sets the variable and a production run is recorded.

Backups (Neon point-in-time recovery, DigitalOcean database backups) keep deleted rows for their own window. The retention promise should say so. **[LAWYER]** for the wording of any customer-facing promise.

## 8. Accounting

- Xero over OAuth. The posting path is `src/server/ledger-posting.ts` and `src/lib/accounting/post/poster.ts`, with idempotency keys. **VERIFIED**
- The pending `fix/xero-preview-only` PR makes posting refuse with 403 unless the server sets `CLEARLINE_XERO_POSTING=1`. Until then the Ledger page is a preview.
- QuickBooks: an adapter exists but has never run against a sandbox, and the poster refuses it. **NOT BUILT** as a product.

Why posting is off by default: a wrong journal in a customer's books is the most expensive mistake this product can make. A preview cannot make it.

## 9. Observability

- Structured JSON logs with a PII scrubber (`src/server/ops/log.ts`).
- Alert rules for failed runs, login spikes, job backlog, a stopped worker, a chain provider outage and backup failure (`src/server/ops/alerts.ts`). Alerts go to the log, a file or email.
- `/api/health` (liveness) and `/api/ready` (includes the worker heartbeat).
- The error tracker supports only `file` or `none`. There is no hosted error service.

**VERIFIED**. A gap: on Vercel, without `CLEARLINE_ERROR_TRACKER`, a refusal is visible only in the Vercel logs.

## 10. Frontend

- Today's screens use the `--cl-*` tokens in `src/app/globals.css` and `src/app/clearline/tokens.css`. These still contain the greens, teals and browns listed in `docs/STEP0_AUDIT.md` §7.2.
- The Azure tokens, palette lint, contrast and colour-blind tests are pending in PR #279. The Azure wireframes for screens A, B and C are pending in PR #281.
- The plan moves the screens onto Azure behind a flag in weeks 2 and 3.
- Inter and IBM Plex Mono are not served today; every user sees the system font. **VERIFIED**

## 11. What could embarrass us in a bank's technical review

1. **The Vercel worker question.** If a reviewer asks where reconciliation jobs run on Vercel, the honest answer today is "it is not settled". Decide it, then write it down.
2. **The hosted-KMS wording** in older docs. The key ring is local. Say so plainly.
3. **Deletion proof.** It needs a real production `retention_runs` row, not a claim.
4. **Unsigned packs.** Any environment without a signing key produces UNSIGNED packs. That is honest, but the demo should be signed.
5. **Single region and single database.** There is no failover design yet. **ASSUMPTION**: acceptable for a pilot, not for production at a bank.
