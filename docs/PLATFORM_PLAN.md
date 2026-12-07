# Platform plan: month-end on Clearline for a cross-border payment company

Status: **PLAN, PR 0.** Written 2026-12-07 from a read of `v1/integrated` @ `032d8b8`. Nothing here is built yet
unless it says **exists**. One branch and one draft PR per item, each under about 300 changed lines, base
`v1/integrated`, tests that fail without the change, the full suite and `npm run build` before each PR.

Clearline never holds or moves money. Every match stays explainable: the records compared, the rule that fired and
the difference type.

## What already exists (so the PRs below build on it, not beside it)

| Area | Exists today | Gap this plan closes |
|---|---|---|
| Jobs | Postgres queue `jobs` / `job_events` (`src/server/db/ops-schema.ts`), claim with `SKIP LOCKED`, retries, dead-letter (`src/server/jobs.ts`), worker `scripts/jobs/worker.ts` (DigitalOcean spec `ops/do/app.production.yaml`) | Production is on Vercel Hobby: no worker runs there, and Hobby cron runs at most once a day. "Run reconciliation" reads the chain inside the request (`src/server/merchant.ts:177`). |
| Chain | Readers for Ethereum, TRON, Polygon, Base, Arbitrum, Solana (`src/lib/clearline/merchant/chain/`); finality and confirmations (`finality.ts`); token list with decimals (`model.ts` `CHAIN_TOKENS`); look-alike token rule `M1.identity.lookalike_token`; primary + one fallback URL (`fallback.ts`); per-read deadline and per-run budget (draft PR #226) | Address listings re-scan from order date to now on every run; one address at a time; at most two URLs; no wrong-network or address-poisoning rule; no "re-check chain". |
| Matching | Engine steps 1–5 (`match.ts`, `reconcile.ts`), rules (`rules.ts`), 14 difference types (`merchant-schema.ts:382`), exceptions with owner and next step | A transfer belongs to exactly one order (deposit-address index). No allocations; one transfer for several invoices is impossible. |
| Uploads | Create → map → validate → confirm (maker-checker for bank statements) → normalise; natural-key upserts give added / existing / conflict | Kept as is. Connectors write through the same normalise targets. |
| Accounting | `docs/POSTING_RULES.md` v0.2 (parts approved 2026-11-01), sign-off screen, CSV journal drafts (`src/lib/clearline/exports/journal-drafts.ts`), Xero/QBO OAuth with sealed tokens (`src/lib/accounting/connect/`, `src/server/ledger-connect.ts`), Xero DRAFT manual journals | Tokens sealed with `CLEARLINE_LEDGER_TOKEN_KEY`, not the KMS. No posting of Payments, no posting log, no account mapping for clearing/fees/FX. |
| Provider APIs | Generic connection + GET pull + signed webhook (`src/server/provider-api.ts`, `src/lib/clearline/provider-api/`), secrets by env-var name only | No schedule; webhook bodies not kept; no BVNK or Triple-A mapping; no sync screen. |
| Security | better-auth with strict same-site cookies, Origin + Idempotency-Key on every mutation, DB-backed sign-in limits, MFA/passkeys, roles `admin, payment_ops, finance, approver, viewer, auditor` (`src/server/authz.ts`), hash-chained audit log (`drizzle/0092`), KMS envelope encryption (`src/server/crypto/`) | Role checks are per service, not proven for every route; match review lets a member review their own work; audit export is JSON-only, 1,000 rows; no public /security page; no SOC 2 readiness note. |

**Roles.** The brief names admin, preparer, approver and viewer. The code has finer roles. E1 maps them instead of
renaming: **preparer = payment_ops or finance**, plus admin, approver and viewer as they are, and auditor (read-only)
stays. Renaming would rewrite every membership and the DB checks; mapping changes no data.

## Order and PRs

`→` marks a dependency. "Migration" means a new `drizzle/NNNN_*.sql` that you run with `npm run db:migrate` after
merging; nothing here runs a migration against production.

### PR 0 — this plan (`docs/PLATFORM_PLAN.md`)

### (A) Live chain reads

**A1 — Chain lookups leave the request** (→ #226). Branch `v1/a1-chain-jobs`.
- "Run reconciliation" with live chain on queues a `reconcile` job and answers 202 at once with the job id. The same
  function then works on the job after the response (`after()` from `next/server`, within `maxDuration`), in
  slices: each slice reads the next targets within the run budget and saves a cursor, so the next slice continues
  where it stopped. When every target was read once, the job writes the reconciliation run.
- `POST /api/control/merchant/jobs/[id]/advance`: the page calls it while a job is open, so work continues without a
  worker. A lease stops two slices running at once.
- `GET /api/cron/jobs` (header `Authorization: Bearer $CRON_SECRET`) and `vercel.json` with one daily cron (Hobby's
  limit) as a backstop. The DigitalOcean worker keeps working unchanged.
- Payments with chain reads still to do show **"Checking chain…"**.
- Files: `src/app/api/control/merchant/reconcile/route.ts`, `src/server/merchant.ts`, `src/server/chain-verify.ts`
  (resumable targets), `src/server/jobs.ts`, new `src/server/job-advance.ts`, new
  `src/app/api/control/merchant/jobs/[id]/advance/route.ts`, new `src/app/api/cron/jobs/route.ts`, `vercel.json`,
  `src/components/merchant/run-progress.tsx`, `src/app/control/merchant/payments/page.tsx`; tests
  `tests/control/chain-jobs.test.ts`.
- New env vars: `CRON_SECRET`; `DATABASE_JOBS_URL` must be set in Vercel (the limited `clearline_jobs` login the
  queue already uses).

**A2 — Fewer, cheaper chain calls** (→ A1). Branch `v1/a2-chain-batching`.
- Ethereum-family: one `eth_getLogs` per block range for all of an entity's deposit addresses (the `topics[2]` array),
  instead of one listing per address.
- Cache by address: the last block read per address and network is stored, so the next run reads only new blocks
  (this also stops the window growing every day). Cache by tx hash: final facts already skip; non-final reads are kept
  for the run only.
- Per call about 8 s (from #226); retry with backoff and jitter (exists in `resilience.ts`); fallback across up to
  three URLs per network: `CLEARLINE_CHAIN_<NET>_RPC_URL_1..3`, keeping `ETHEREUM_RPC_URL`,
  `CLEARLINE_CHAIN_TRON_RPC_URL_1` and `TRONGRID_API_KEY` as they are.
- Files: `chain/ethereum.ts`, `chain/fallback.ts`, `chain/client.ts`, `chain/networks.ts`, `src/server/chain-verify.ts`,
  new table `chain_address_cursors` (migration) in `src/server/db/merchant-schema.ts`; tests
  `tests/clearline/merchant/chain-batching.test.ts`.

**A3 — Correctness checks** (→ A1). Branch `v1/a3-chain-correctness`.
- Confirmations before final: exists (`finality.ts`); add the tests that prove a transfer below the depth is never
  final and never matched as final.
- Token allowlist: exists (`CHAIN_TOKENS`); a transfer of a look-alike contract stays an exception (counterfeit).
- Decimals per token: exists; add a cross-token test (USDT-TRON 6, USDC-Ethereum 6, a 18-decimal token refused).
- New rules: **wrong network** (the provider says network X; the tx is found only on Y, or the token arrived on
  another EVM chain at the same address) and **address poisoning** (a claimed tx paid an address that shares the first
  and last characters of the deposit address but is not it; dust or zero-value transfers from look-alike senders).
  Both are typed differences with an owner and a next step, never auto-matched.
- Files: `src/lib/clearline/merchant/match.ts`, `rules.ts`, `merchant-schema.ts` (`DIFFERENCE_TYPES`, migration if the
  list is a DB check), new `src/lib/clearline/merchant/poisoning.ts`; tests in `tests/clearline/merchant/`.

**A4 — Run status you can read** (→ A1). Branch `v1/a4-run-status`.
- Runs page and payment page: progress (addresses read / to read), errors in plain English (map of codes to
  sentences), and a **Re-check chain** button for one payment or the whole entity (queues a chain-only job).
- Files: `src/components/merchant/run-progress.tsx`, `job-queue.tsx`, `src/app/control/merchant/runs/page.tsx`,
  `payments/[orderId]/page.tsx`, new `src/lib/clearline/merchant/run-words.ts`, `src/server/job-queue.ts`; tests
  `tests/control/recheck-chain.test.ts`, one Playwright check; screenshots in the PR.

**A5 — USDC adapter interface; Base first, behind a flag** (last). Branch `v1/a5-usdc-adapters`.
- A small `UsdcAdapter` interface (network id, token contract and decimals, finality rule, reader factory, address
  check) that the existing readers implement; Solana, Polygon and Arbitrum register later.
- Base on when `CLEARLINE_CHAIN_BASE=1` and `BASE_RPC_URL` are set (both names exist); setup can then enable Base for an
  entity. Off by default.
- Files: new `chain/adapters.ts`, `chain/networks.ts`, `chain/client.ts`, `src/lib/clearline/merchant/config.ts`; tests.

### (B) Split payments

**B1 — Allocations** (migration). Branch `v1/b1-allocations`.
- Table `payment_allocations`: org, id, the payment (a chain transfer key or a provider payment id), the order, amount
  in fiat minor units and token base units, status `proposed | confirmed | released`, proposed by / confirmed by
  (different people), timestamps, reason. A payment's allocations never exceed it; an order's remainder =
  invoice − confirmed allocations, computed in SQL and in the engine.
- Files: `src/server/db/merchant-schema.ts`, `drizzle/0103_payment_allocations.sql`, new `src/server/allocations.ts`,
  RLS like the other merchant tables; tests `tests/control/allocations.test.ts`.

**B2 — Suggested allocations** (→ B1). Branch `v1/b2-allocation-suggest`.
- Pure function `suggestAllocations` (`src/lib/clearline/merchant/allocate.ts`): reference first, then exact sums of
  open invoices of the same customer and currency within the tolerance band, then dates. It proposes; a reviewer
  confirms. The engine uses only **confirmed** allocations, and never marks a match above the existing confidence
  rules. New rule ids `M6.allocation.*` with the invoices covered in the explanation.
- Files: `allocate.ts`, `match.ts`, `rules.ts`, `src/server/merchant.ts`; tests.

**B3 — Allocation UI** (→ B2). Branch `v1/b3-allocation-ui`.
- Payment page: allocation editor (suggested rows, amounts, confirm by a second person). Invoice view: remaining
  balance and the payments covering it. Explanation lists every invoice covered.
- Files: `src/app/control/merchant/payments/[orderId]/page.tsx`, new `src/components/merchant/allocation-editor.tsx`,
  new route `src/app/api/control/merchant/allocations/route.ts`; tests + screenshots.

**B4 — Allocation exceptions** (→ B2). Branch `v1/b4-allocation-exceptions`.
- Typed differences: `allocation_remainder` (part of a payment or invoice left), `over_allocated`, and
  `allocation_open` (proposed and not confirmed past the tolerance days). Each opens an exception with an owner.
- Files: `match.ts` / `reconcile.ts`, `merchant-schema.ts` `DIFFERENCE_TYPES`, `src/server/merchant.ts`; tests.

### (C) Xero posting

**C1 — Posting rules first. STOP for your sign-off before C3.** Branch `v1/c1-posting-rules`.
- `docs/POSTING_RULES.md` v0.3: one section for platform posting covering the clearing account, receivables,
  provider fees, FX gain/loss, rounding, partial / over / under payments, refunds, split payments (B), the posting date
  in the organisation's timezone and the period lock. Everything new is DRAFT until you sign it.

**C2 — Xero connection, tokens under the KMS, account mapping.** Branch `v1/c2-xero-connect`.
- The connection screen exists (`docs/LEDGER_CONNECT.md`). Change: tokens sealed with the organisation's KMS data key
  (`src/server/crypto/org-keys.ts`, `CLEARLINE_KMS_KEYS`) instead of `CLEARLINE_LEDGER_TOKEN_KEY` (old tokens still
  open, then re-sealed); read the Xero organisation's base currency and timezone; map clearing, fees, FX and rounding
  accounts. Files: `src/lib/accounting/connect/seal.ts`, `src/server/ledger-connect.ts`, a mapping page under
  `src/app/control/merchant/ledger/`; tests.

**C3 — Post approved reconciliations** (→ C1 signed, C2). Branch `v1/c3-xero-post`.
- Only approved records: Xero Payments against invoices, ManualJournals for fees and FX, one idempotency key per
  posting (`Idempotency-Key` header and a unique key in our table), Xero's rate limits (60/min, 5,000/day) respected.

**C4 — Posting log** (→ C3, migration). Branch `v1/c4-posting-log`.
- Table `ledger_postings`: status, Xero ids, attempts, errors, reversal link. Screen with retry and reverse. Tested
  against the Xero Demo Company only; CSV export stays as the fallback.

**C5 — QuickBooks Online stub.** Branch `v1/c5-qbo-stub`. An interface the Xero poster implements, a QBO class that
refuses with "not built", and a note in `docs/LEDGER_CONNECT.md`.

### (D) Provider APIs

**D1 — Connector framework** (migration). Branch `v1/d1-connectors`.
- On the existing connection / pull / webhook code: scheduled pulls (a `provider_pull` job kind, run by A1's job
  path), raw webhook payloads kept encrypted (`src/server/crypto/fields.ts`) with the retention rules, and dedupe
  against uploaded files through the same natural keys (a payment from the API and the same payment from a CSV is
  "existing", not a second payment).
- Files: `src/server/provider-api.ts`, `src/lib/clearline/provider-api/*`, `src/server/db/provider-api-schema.ts`,
  `src/server/jobs.ts`, `src/server/job-handlers.ts`; tests.

**D2 — BVNK** (→ D1). Transaction report API + webhooks mapped to the same records as a BVNK CSV upload. Sandbox only;
built against BVNK's public API docs with recorded fixtures. Needs sandbox credentials from you to run live.

**D3 — Triple-A** (→ D1). Same pattern. If the public docs do not cover the fields, the PR says **needs sandbox
access**.

**D4 — Sync status** (→ D1). Last sync, errors in plain English, **Pull now**. Screenshots.

### (E) Security groundwork (code only, no paid audit)

**E1 — Roles on every route.** A test walks every `src/app/api/control/**/route.ts` and proves each handler goes
through `read`/`mutate` and a role check; the role names shown to people use the mapping above; maker ≠ approver added
where missing (match review). Files: `src/server/authz.ts`, `src/server/merchant.ts`, tests.

**E2 — Audit-log export.** CSV and JSON for a date range, every row, with the hash-chain check result in the file.
Files: new `src/server/audit-export.ts`, `src/app/api/control/audit/export/route.ts`; tests.

**E3 — Session hardening.** Most exists (secure, http-only, strict same-site cookies; Origin + idempotency checks;
sign-in limits). Adds the tests that prove it, and an `SsoProvider` interface so SAML/OIDC can be added without
changing the session code. Files: `src/server/auth.ts`, new `src/server/sso.ts`; tests.

**E4 — `docs/SECURITY.md` and a public `/security` page.** Data handled, encryption at rest and in transit, access
controls, backups, incident contact, never moves money. Only what is true today.

**E5 — `docs/SOC2_READINESS.md`.** Trust Services Criteria checklist: in place, partly, missing. Claims nothing we do
not have.

## What I need from you (collected as the PRs open)

- Vercel env vars as each PR names them (A1: `CRON_SECRET`, `DATABASE_JOBS_URL`).
- `npm run db:migrate` after merging a PR that says "migration".
- C1 sign-off before C3. A Xero developer app (free) for the Demo Company test: `XERO_CLIENT_ID` / `XERO_CLIENT_SECRET`.
- BVNK and Triple-A sandbox accounts if you want live sandbox tests (D2, D3).
- Merge order: #226, then the A PRs in order; each later PR says what it depends on.
