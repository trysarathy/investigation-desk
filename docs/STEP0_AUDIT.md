# Step 0: repo map, CI root causes, UI audit and claims check

Master prompt, "First output", items 1 and 2. Written 13 Dec 2026 against `origin/v1/integrated` at a0e8f10. It is a read-only audit: nothing in `src/` changed. Paths are relative to the repo root and cite `file:line` at that revision.

Labels: **VERIFIED** means checked in the code or in a primary source opened on this date. **ASSUMPTION** means not checked, or checked only in a secondary source. Regulatory, tax and accounting points are flagged for a lawyer or accountant. They are not stated as settled.

## 0. Where the open PRs stand

| PR | Branch | Head | CI | Merged |
|---|---|---|---|---|
| #265 | fix/rounded-rate-tolerance (B-02) | 1adf6c9 | 14/14 green | No |
| #266 | fix/bank-account-tieout (B-04) | 4d72c83 | 14/14 green | No |
| #267 | fix/status-words-whole-file (B-01) | 7e14ca1 | 14/14 green | No |
| #268 | fix/partial-batch-tieout (B-03) | d2be32f | 14/14 green | No |
| #269 | feat/unidentified-receipts (B-05) | 0f5149a | 14/14 green | No |
| #270 | fix/large-upload-limit-error (B-14) | 98dc5d3 | 14/14 green | No |
| #271 | fix/ci-control-db-shared | 029e083 | 14/14 green | No |
| #272–#277 | UX 1/6 to 6/6 | see each PR | 14/14 green | No |

The master prompt's delivery order assumes #265–#270 are merged. They are not. AGENTS.md says agents never merge, so the founder merges them. The suggested order is #271 first, because it carries the shared CI fixes, then #265–#270 in number order. Each of #265–#270 also carries #271's commit, so that part merges cleanly once #271 is in. Three pairs touch the same source files and may conflict: #266 and #268 (`bridge.ts`, the batch page), #265 and #269 (`match.ts`), and #267 and #270 (`upload-forms.tsx`). After merging one of a pair, rebase the other and re-run CI before merging it.

## 1. CI-failure root causes (#265–#270)

| Failure | Job | Root cause | Fix | Where |
|---|---|---|---|---|
| Sample-company reset: `canceling statement due to statement timeout` in `packData` (5 of 6 PRs) | control-db | The `match_records ⋈ invoices` join under RLS chose a nested loop when the planner had no statistics for a freshly built organisation. It took 34 s against a 15 s timeout. | Read the two tables separately (`entityMatchRecords`) in `packData`, `monthEndView` and `monthEndPackModel`, with a regression test that recreates the no-statistics state | #271 |
| `ledger-grade` failed with an unhandled `57P01` although every test passed | control-db | The test dropped its throwaway database `with (force)` right after `pool.end()`, which resolves before the backend closes. Postgres then sent FATAL 57P01 to a client no longer listening. | Wait up to 10 s for the test's own connections to close, and keep an error listener on each pool | #271 |
| `pickup-sources` skipped a file written in the current millisecond | ci | With no minimum age, a same-millisecond file was treated as still being written | Same-millisecond files are picked up when no minimum age is set | #271 |
| `field-encryption.test.ts`: engine input hashes differed between organisations | control-db | A real B-04 bug: the engine input carried `configuredAccount.id`, a per-organisation UUID | Carry only the configured account's last four digits (commit 6e6162b) | #266 |
| `bring-in-chunks.test.ts`: table order differed on CI | control-db | `order by 1` on table names depends on collation; CI's en_US sorts `settlement_batches` before `settlement_batch_lines` | Sort by the column under `collate "C"` (commits 175de28, 98dc5d3) | #270 |
| `apt-get` 403 on the runner | security-headers | Transient mirror refusal on the GitHub runner, not a code fault | Job re-run; no code change | (runner) |

All were checked by running CI again on the head SHAs above. No test was skipped or quarantined to get green.

---

## 2. Architecture map

**Surfaces (src/app).** 95 `page.tsx` files. The current product is the merchant workspace under `/control/merchant/*`. Its layout is `src/app/control/merchant/layout.tsx:26-74` and its menu is `src/server/merchant-nav.ts:7-49`. Older surfaces are still routed:
- `/clearline/*`: the synthetic console (`src/app/clearline/tokens.css`)
- `/control/(app)/*`: the rc5 pilot Control
- `/funding`, `/requests`, `/payments`, `/inbox`, `/books`, `/bulk`, `/investigate`, `/mentor-demo`, `/pay/[publicId]`, `/status`

The platform operator console is `src/app/control/platform/page.tsx`. Sign-in flows are under `src/app/control/sign-in/*`.

**Server modules (src/server).** Services wrap every tenant read and write in `withTenant` (`src/server/tenant.ts:41-45`). It sets `app.user_id` and `app.org_id` per transaction with `set_config(...,true)`, and RLS reads those values.
- Merchant core: `merchant.ts`, `merchant-ui.ts`, `uploads.ts`, `normalise.ts`, `exports.ts`, `ledger-posting.ts`
- Job queue and worker: `jobs.ts`, `job-handlers.ts`
- Integrity: `integrity/*`
- Crypto: `crypto/*`
- Privacy: `privacy/*`
- Sample company: `sample-company/*`

**Matching engine (pure, src/lib/clearline/merchant).**
- `reconcile()` is at `reconcile.ts:108`.
- Steps 1–4 are in `match.ts`: identity → reference → checks → explained tolerance (`match.ts:1-5`). The entry point is `matchPayments` at `match.ts:510`.
- Settlement batch "bridges" are in `bridge.ts:125`.
- Split allocations (one payment to many invoices) are in `allocations.ts:89`.
- Rule IDs live in `rules.ts`.
- Address-poisoning checks are in `poisoning.ts`.
- FX and revaluation: `fx.ts`, `revaluation.ts`. Posting rules: `posting-rules.ts`. Journal: `journal.ts`.
- A separate, older "investigation" engine lives in `src/lib/engine/{rules,run}.ts`.

**DB schema and migrations.**
- Drizzle schema: `src/server/db/schema.ts` (452 lines), which re-exports the domain schemas `merchant-schema.ts`, `upload-schema.ts`, `crypto-schema.ts`, `sample-schema.ts` and others.
- SQL migrations: `drizzle/0000_init.sql` … `drizzle/0107_ledger_postings.sql`, with gaps in the numbering (0033, 0043, 0045, 0052, 0055–0067).
- 64 `ENABLE ROW LEVEL SECURITY` statements across the migrations.
- Migrations are expand-only, checked in CI (`.github/workflows/ci.yml`, job `migrations`).

**RLS and tenant isolation.**
- Every table uses a pattern like `merchant_isolation ... USING (org_id = app_org_id() AND app_is_member(org_id))`, for example `drizzle/0098_sample_company.sql:47`.
- Restrictive auditor policies, for example `drizzle/0098_sample_company.sql:52-58`.
- Separate database logins: runtime, `clearline_jobs`, `clearline_provisioning` (`src/server/db/provisioning.ts:21-47`) and owner/retention.
- Isolation tests: `tests/control/merchant-security.test.ts:56` ("provider / merchant isolation") and `tests/control/entity-scope.test.ts`, among about 23 control test files that cover cross-organisation cases.

**Background jobs and cron.**
- Job worker: `scripts/jobs/worker.ts` (`--interval-seconds 60`). Handlers are reconcile, revaluation, pickup and retention (`src/server/job-handlers.ts:107-110`).
- The worker runs in Docker (`Dockerfile.prod:5`, `docker-compose.prod-local.yml:84-89`).
- The only Vercel cron is `/api/control/cron/chain-checks`, every minute (`vercel.json:3`; route at `src/app/api/control/cron/chain-checks/route.ts`).
- Full retention: `scripts/jobs/retention.ts` (owner login, default 24 h interval).
- Staging scheduled job `purge-uploads` runs daily at 03:10 Asia/Singapore (`ops/do/app.staging.yaml:65-73`).

**Chain readers.**
- `TronReader` at `src/lib/clearline/merchant/chain/tron.ts:33`.
- `EthereumReader` at `src/lib/clearline/merchant/chain/ethereum.ts:52`, with an allow-list of read-only RPC methods (`ethereum.ts:18,75`).
- Also in that folder: `solana.ts`, `finality.ts`, `recorded.ts`/`recording.ts` (recorded fixtures), `fallback.ts`, `budget.ts`.
- Server side: `src/server/chain-checks.ts`, `src/server/chain-check-queue.ts`, `src/server/chain-verify.ts`.

**Ingest and parsers.**
- File sniffing: `src/lib/clearline/ingest/sniff.ts:105`.
- Tabular input: CSV, XLSX and JSON (`ingest/csv.ts`, `xlsx.ts`, `json.ts`).
- Bank formats in `ingest/bank/`: `camt053.ts`, `camt054.ts`, `mt940.ts`, `mt942.ts`, `bai2.ts`.
- Provider export adapter with a per-provider column mapping: `src/lib/clearline/merchant/adapters/provider-export.ts:1-30`.
- Settlement adapter: `adapters/settlement.ts`.
- Mapping templates: `src/lib/clearline/mapping/*`.
- Pickup from a folder or S3: `src/server/pickup/*`, `src/server/upload-pickup.ts`.

**Exports.**
- Evidence pack (PDF/CSV/JSON, with a SHA-256 audited): `src/server/merchant-ui.ts:807-818`.
- Month-end pack (ZIP/PDF/XLSX): `src/server/exports.ts:213` and `src/lib/clearline/exports/month-end-pack.ts`.
- Signed pack (manifest.json with per-file SHA-256 plus an Ed25519 `signature.json`): `src/server/integrity/pack.ts:13-17,66-69` and `src/server/integrity/signing.ts`.
- Journal drafts CSV for Xero/QuickBooks: `src/lib/clearline/exports/journal-drafts.ts`.
- Post to Xero: `src/server/ledger-posting.ts:24-30,101` and `src/lib/accounting/post/poster.ts`.

**Auth and roles.**
- better-auth: `src/server/auth.ts:43`.
- Passkeys and MFA: `webauthn.ts`, `mfa-gate.ts`. Passwordless: `passwordless.ts`.
- Roles: `src/server/authz.ts:8` (`APP_ROLES`) and `ROLE_LABELS` at `authz.ts:12-21`.
- Permission matrix: `authz.ts:69-100`.
- Entity-scoped memberships: `drizzle/0053_entity_scoped_memberships.sql`.

**Demo and sample seeding.**
- Demo build: `src/server/demo-seed.ts:61` (`seedDemo`), `src/server/merchant-seed.ts:85`, `scripts/demo/*`.
- Sample company: `src/server/sample-company/{platform,build,shell}.ts`, using the pack in `src/lib/clearline/sample/pack/*`.
  - 98 units = 1 setup + 30 days × 3 entities + writeoffs + assign + 3 exports + 2 trade (`src/lib/clearline/sample/units.ts:16-24`; `pack/index.ts:39-41`).

**CI workflows (.github/workflows).**

| Workflow | Job | What it runs |
|---|---|---|
| `ci.yml` | `ci` | `npm ci`; `tsc --noEmit`; `scripts/ops/check-log-safety.mjs`; `vitest run`; `build:prod-check`; check-chain-recording `--expect absent` (twice) |
| `ci.yml` | `control-db` | `scripts/db/setup-local.sh` (Postgres); `npm run test:control` |
| `ci.yml` | `migrations` | expand-only check since the base |
| `ci.yml` | `lint` | `npm run lint` (eslint 9) |
| `control-e2e.yml` | `control-e2e` | DB setup; `next build`; `e2e:control` (Playwright) |
| `merchant-e2e.yml` | `merchant-e2e` | two DBs; `next build`; check-chain-recording `--expect present`; `playwright.merchant.config.ts`; `playwright.onboarding.config.ts` |
| `clearline-browser.yml` | | `playwright.clearline.config.ts` |
| `funding-browser.yml` | | `playwright.funding.config.ts` |
| `mentor-browser.yml` | | mentor Playwright |
| `funding-replay.yml` | | five-case CLI replay |
| `security.yml` | `dependency-audit` | `npm audit` plus `audit-gate.mjs` |
| `security.yml` | `secret-scan` | `scripts/security/secret-scan.mjs --diff` and `--tree` |
| `security.yml` | `security-headers` | Playwright `headers.spec.ts`; also runs on a weekly cron |
| `deploy-staging.yml` | | ci, control-e2e and merchant-e2e, then a Docker build/push to DO, deploy, smoke test |
| `deploy-production.yml` | | manual: verify the sha passed staging, then deploy and smoke test |
| `uptime.yml` | | hourly smoke test of app.clearlineconnect.org |

**Data flow (upload to accounting export).**
1. Upload: `createUpload` (`src/server/uploads.ts:293`) → preview (`:438`) → `setUploadMapping` (`:452`) → `validateUpload` (`:484`) and `validationReport` (`:535`) → `decideUpload` (confirm; a second person for bank statements) (`:557`).
2. Normalise: `normaliseUpload` (`src/server/normalise.ts:362`) writes canonical rows. Seed and sample paths call `ingestAdapterOutput` directly (`src/server/merchant.ts:127`).
3. Match: `runReconciliation` (`src/server/merchant.ts:169`) → `reconcile()` (`reconcile.ts:108`) → `matchPayments`, `buildBridges` and `suggestSplit`.
4. Exceptions: `exceptionsView` and `assignException` (`src/server/merchant-ui.ts:318,380`).
5. Approval: `proposeWriteoff` and `decideWriteoff` (`src/server/merchant.ts:422,441`; two people, enforced in the DB); listed by `listMerchantApprovals` (`merchant-ui.ts:527`).
6. Evidence pack: `evidencePack` (`merchant-ui.ts:807`) and the signed pack (`integrity/pack.ts`).
7. Accounting export: `monthEnd` (`src/server/merchant.ts:749`), journal drafts CSV, and Finance-triggered `postJournalToXero` (`ledger-posting.ts:101`).

**Test count.**
- 306 `*.test.ts` files and 0 `*.test.tsx` files. 217 run under `vitest.config.mts`; 89 are DB-backed and run under `vitest.control.config.ts` in `tests/control`.
- About 3,338 static `it(`/`test(` declarations in those files, 806 of them in `tests/control`. A further 66 `.each(` tables expand into more cases at runtime.
- 46 Playwright `*.spec.ts` files: `tests/e2e-merchant` 15, `browser` 9, `e2e-demo` 7, `e2e-control` 6, `platform` 4, `e2e-onboarding` 3, `prodlocal` 1, `qa-release-v2` 1.
- About 232 `test(` declarations in those specs; many run under both desktop and mobile projects.
- The "2,000+ automated tests" claim is consistent with about 3,570 declared cases. Note this counts declarations, not executed results. The DB suite needs Postgres and fails as "BLOCKED" without it (`vitest.control.config.ts:4-5`).

---

## 3. UI audit

### a) Screens

All routes are under `src/app/control/merchant` unless stated. The nav order is `src/server/merchant-nav.ts:7-25`.

| Screen | Route | Main parts | Purpose |
|---|---|---|---|
| Get started | `/control/merchant/getting-started` | page (h1 "How to get started", :41) | `gettingStartedSteps` (server/getting-started.ts): a checklist "N of M steps done" (:53) |
| Overview | `/overview` | `FreshnessStrip`, `DecisionChip` | h1 "How Clearline works" (:35): counts and data freshness |
| Daily report | `/control/merchant` (page.tsx:55) | `EntityDayTable`, `DateTable`, `RunReconciliation` | Per-entity daily reconciliation report |
| Payments | `/payments`, `/payments/[orderId]` | `PaymentsTable` | Paged payment list with filters; detail with timeline, rule and step |
| Exceptions | `/exceptions`, `/exceptions/[id]` | `ExceptionsQueue`, `ReviewQueue`, `exception-optimism` | Open exceptions plus the review queue; assign, add evidence, resolve |
| Trade cases | `/trade`, `/trade/[id]` | `StaticTable`, `NewCaseForm` | MT700/document cross-check. Shown only with `CLEARLINE_TRADE_FINANCE=1` or in a sample company (merchant-nav.ts:42) |
| Batches | `/batches`, `/batches/[id]` | `BatchesTable` | h1 "Settlement batches": gross − fees − refunds = net = bank line |
| Uploads | `/uploads`, `/uploads/[id]` | `UploadForm`, upload-review-forms, `StaticTable` | Upload, map, validation report, confirm |
| Runs | `/runs` | `ScheduleForm`, `RunReconciliationLive`, `ChainCheckProgress`, job-queue | Run history, schedules, background jobs |
| Approvals | `/approvals` | `ApprovalCard`, `SubmitWriteoff` | Write-off and allocation approvals |
| Notifications | `/notifications` | `AcknowledgeNotice`, `MarkNotificationsRead` | In-app notifications |
| Month-end | `/month-end` | `EntityMonthForm`, `period-close` | Month-end packs (ZIP/PDF/XLSX/signed), journal drafts, period lock |
| Evidence packs | `/evidence` | `EvidenceBadge`, `StatusBadge` | PDF/CSV/JSON and signed packs. Listed only for `merchant_export` roles |
| Accounting export | `/accounting` | `EntityMonthForm`, `PendingSignOff` | Proposed journal entries per entity and month |
| Ledger | `/ledger` | ledger-forms | Connect Xero/QBO (sandbox), import invoices, Post to Xero |
| Posting rules | `/posting-rules` | `StepUp`, `ActionButton` | h1 "Posting rules sign-off": an Admin signs the rules |
| Pilot metrics | `/pilot` | `MinutesForm`, `ReviewButtons` | Pilot time and accuracy metrics |
| Settings | `/settings` | `PolicyForm`, `GrantForm`, `RetentionForm`, `UsageMeters` | Tolerance policy, provider grant, retention days |
| Setup | `/setup` | onboarding wizard | Shown only for Admins with a provisioning DB configured (merchant-nav.ts:48) |
| Admin | `/admin` | `MembersTable`, `InvitationsTable`, `AuditTable` | Members, invitations, audit log |
| Access review | `/access-review` | `AccessTable` | Admin access review (an `access_review` permission and no entity scope) |
| Security | `/control/security` (outside the merchant shell) | security-forms | MFA, passkeys, sessions |

Other pages not in the list:
- Merchant workspace: `/audit` (the Auditor's only page), `/allocations/[paymentId]`, `/reconstruct` (Case reconstruction), `/batches/[id]`.
- Provider console: `/provider`, `/provider/onboarding`, `/provider/pilot`, `/provider/merchants/[id]`.
- Control: `/control/platform` (operator console), `/control/verify` (public pack verifier), `/control/invite`, the sign-in pages, the `/control/(app)/*` pilot, and the legacy routes listed in §2.

### b) Components (src/components)

**ui (shared primitives).**
- `Amount`: exact decimal display.
- `CommandPalette`: ⌘K pages, actions and search.
- `DataTable`: sort, filter, column menu, j/k rows.
- `LiveRefresh`: protects unsaved forms.
- `Mono`: hash/id display with explorer links.
- `NavPending`: skeleton during navigation.
- `ShortcutSheet`: the "?" dialog.
- `Skeleton`.
- `StatusBadge` and `EvidenceBadge`: 7 statuses and the evidence levels.
- `ThemeToggle`.
- `icons`.
- Supporting files: `logic.ts` (keys, explorer URLs, sort) and `token-pairs.ts`.

**merchant.**
- `ui.tsx`: `Chip` (ok/warn/info/amber/plain), `DataChip`, `SampleNotice`, `DecisionChip`, `Chain/Provider/Bank/Ledger/EvidenceChip`, `Empty`, `PendingSignOff`.
- `Nav`.
- `StaticTable`: a server-fed `DataTable`.
- `EntityMonth`: a GET entity/month picker.
- `FiatAmount`.
- `freshness`: `FreshnessStrip`.
- `payments-table`.
- `report-tables`: daily and batches tables.
- `exceptions-queue`.
- `exception-optimism`: optimistic assign, note and evidence.
- `approval-card`.
- `allocation-editor`.
- `forms` (441 lines): all merchant mutations.
- `upload-forms` (457 lines): upload, map, detection hints.
- `upload-review-forms`.
- `run-progress`.
- `chain-checks`.
- `job-queue`.
- `period-close`.
- `ledger-forms`.
- `admin-tables`.
- `SampleNote`.
- Demo only: `DemoBar`, `DemoSwitcher`, `PresenterGuide`, `ResetDemoButton`, `FeedbackNote`.

**control.**
- `HeaderOrgSwitcher` and `OrgSwitchMenu`.
- `Nav` (legacy Control).
- `AuthFrame`.
- `LegalFooter`.
- `forms`.
- `security-forms`.
- `passwordless`.
- `create-account`.
- `member-status`.
- `ui.tsx`.

**Other groups.**
- `onboarding`: invite forms.
- `platform`: `SampleCompanySection`, `SignupsSection`.
- `self-serve`: `Workspace` notices and `UsageMeters`.
- `trade`: forms.
- `reconstruct`: `ReconstructionViewer`.
- Legacy: `clearline/*` (its own `Chip`, `AppShell` and so on), `funding`, `mentor-demo`, `requests` (`StatePill`/`TonePill`), `books`, and the top-level `Shell`/`QueueTable`/`BulkRunner`/`Investigation`.

### c) Inconsistencies

**Spacing.**
- `src/app/globals.css` defines no spacing tokens. Only `--cl-radius` exists (`globals.css:156`).
- `--cl-space-1..10` exist only in the legacy `src/app/clearline/tokens.css:101-103`.
- Across all `*.module.css` files: 848 padding/margin/gap declarations use raw px and 0 use `var()`.
- Inline styles: 29 `style={{` in the merchant pages and components. Examples: `month-end/page.tsx:122-126` (repeated `padding:"4px 0"`), `posting-rules/page.tsx:69`, `month-end/loading.tsx:8`.

**Type sizes.**
- 32 distinct `font-size` values in CSS modules: 9, 10, 11, 11.5, 12, 12.5, 13, 13.5, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28, 29 and 30px, plus 0.875rem, 0.92em, two `clamp()` values, and `var(--cl-text-xs|sm|md|lg)`.
- The most common are 12px (110), 13px (85), 11px (44) and 14px (39).
- Only 8 uses of `--cl-text-*` tokens, which are defined only in `src/app/clearline/tokens.css:88`.

**Colours.**
- `globals.css` holds about 137 `--cl-*` declarations, light and dark.
- `tests/no-raw-colours.test.ts` exists. It fails on any raw colour outside an exception list (`:16-28`) and is backed by `tests/design-tokens.test.ts`.
- No raw hex was found in merchant TSX or module CSS outside those exceptions.

**Status chip variants (at least five systems).**
- merchant `Chip` with 5 tones (`components/merchant/ui.tsx:41-45`)
- ui `StatusBadge` with 7 kinds (`components/ui/StatusBadge.tsx:7-16`)
- clearline `Chip` with tone, family and shape (`components/clearline/ui.tsx:20`)
- requests `StatePill`/`TonePill` (`components/requests/StatePill.tsx:4,17`)
- control `member-status`

The labels disagree. `DecisionChip` says "Suggested for review" (`merchant/ui.tsx:81`), while `StatusBadge` maps `suggested_for_review` to "Needs review" (`StatusBadge.tsx:12`).

**Loading, error and empty states.**
- `loading.tsx` exists at the root, `control`, `control/merchant`, and in `posting-rules`, `month-end`, `approvals`, `ledger`, `uploads`, `uploads/[id]`, `accounting` and `runs` (plus `cases/[id]`, `pay/[publicId]`).
- All other merchant routes fall back to `control/merchant/loading.tsx`: overview, payments, exceptions, trade, batches, notifications, evidence, pilot, settings, setup, admin and access-review.
- `error.tsx` exists only at `src/app/control/merchant/error.tsx` and `src/app/clearline/error.tsx`. There is no root `error.tsx` or `global-error.tsx`, and none for `/control/security`, `/control/platform` or `/control/(app)`.
- Empty states use `<Empty>` consistently, for example `uploads/page.tsx:36,40,49` and `batches/page.tsx:18`.

**Copy and terms.**
- The nav label and the page h1 differ on four pages:
  - "Get started" vs "How to get started" (`getting-started/page.tsx:41`)
  - "Overview" vs "How Clearline works" (`overview/page.tsx:35`)
  - "Batches" vs "Settlement batches" (`batches/page.tsx:15`)
  - "Posting rules" vs "Posting rules sign-off" (`posting-rules/page.tsx:33`)
- Words used: "transfer" (32) is used for chain moves and "payment" for provider and order records. "transaction" appears once (`uploads/[id]/page.tsx:205`). "issue" is used only for validation rows (`uploads/[id]/page.tsx:156`); exceptions are consistently "exception". Write-offs appear as "write-off" (27), "writeoff" (35, mostly identifiers) and "Write off" (`approvals/page.tsx:56`).
- The approvals page shows a raw enum: `p.matchDecision?.replace(/_/g," ")` (`approvals/page.tsx:56`).
- Rule IDs shown on screen (`M4.tolerance.*`, `M4.split.sum`):
  - `exceptions/[id]/page.tsx:68`
  - `payments/[orderId]/page.tsx:175,209`
  - `approvals/page.tsx:64`
  - `accounting/page.tsx:70`
  - `allocations/[paymentId]/page.tsx:42,65`
  - `provider/merchants/[id]/page.tsx:35`
  - `exceptions/page.tsx:35`, which falls back to `ruleId` as the "reason"
- Posting copy contradicts itself. Month-end says "Files only: nothing is posted to any ledger" (`month-end/page.tsx:120`), while the Ledger page offers Post to Xero (`ledger/page.tsx:61`).
- Broken link (probable): `href="/verify"` at `month-end/page.tsx:124` and `payments/[orderId]/page.tsx:282`. The verifier lives at `/control/verify`, and no `src/app/verify` or rewrite exists (checked `src/middleware.ts` and `next.config.mjs`). The evidence page links correctly (`evidence/page.tsx:33`).

### d) "Still being prepared (0 of 98 steps)" next to "No uploads yet"

**Where the copy comes from.**
- The banner is `SampleNotice` (`src/components/merchant/ui.tsx:63-70`). It shows "Still being prepared ({progress}, {unitsDone} of {unitsTotal} steps)" when `status.ready` is false.
- The merchant layout renders it for any organisation whose `dataMode === "sample_company"`: `sampleStatus` (`layout.tsx:31`) and the data notice (`layout.tsx:59`).
- `sampleStatus` (`src/server/sample-company/shell.ts:14-17`) reads the `sample_companies` row. `ready = finished_at !== null`, `unitsDone = units_done`, and `unitsTotal` comes from the row (98 = `SAMPLE_UNITS_TOTAL`, `units.ts:16-24`).
- "No uploads yet." comes from `src/app/control/merchant/uploads/page.tsx:49` when `uploadsOverview(ctx).uploads.length === 0`.

**What the evidence shows.** The progress row exists; it is not missing. `prov_sample_create` inserts it with `units_done=0` (`drizzle/0098_sample_company.sql:151`, called from `src/server/sample-company/platform.ts:45-49`). "0 of 98" therefore means the org was created but the build loop never completed a single unit.

**Likely root cause.**
1. No server process advances the build. The only driver is a client loop in the operator's browser:
   - `SampleCompanySection.tsx:45-56` POSTs `/api/control/platform/sample-company/step` up to 1,000 times, 3 s budget each (`platform.ts:20`), with the note "Keep this page open" (`:81`).
   - No job kind or cron covers it. `vercel.json:3` has only chain-checks, and `job-handlers.ts:107` has only reconcile, revaluation, pickup and retention.
   - So if the operator's tab closed, or the first step failed, nothing resumes it until someone clicks "Continue building" (`:89-91`).
2. A failing unit records no progress.
   - `stepSampleCompany` writes `done` in `finally` (`platform.ts:100-103`), so an exception in unit 0 (`setup`, `build.ts:91-105`) leaves `units_done=0`. The error is shown only in the operator's tab as "Refused: …" (`SampleCompanySection.tsx:96`).
   - Unit 0 needs the provisioning login. Without it the step throws `PROVISIONING_NOT_CONFIGURED` (`src/server/db/provisioning.ts:21-22`).
   - Unit 0 also needs the fictional people (`build.ts:66-75`).
3. People can be put into an unfinished sample company.
   - Self sign-up joins only a finished one (`drizzle/0101_self_signup.sql:101-102`).
   - But the operator's invite target list excludes only retired sample companies, not unfinished ones (`drizzle/0099_sample_invitation_guard.sql:14-17`).
   - The creating operator is also the company's Admin. Both groups therefore see the half-built workspace.
4. "No uploads yet" is expected even after a finished build. The builder ingests pack data with `ingestAdapterOutput` (`build.ts:103,110`), not the upload pipeline, so no `uploads` rows are ever created for a sample company. Meanwhile `usesUploadPipeline` includes `sample_company` (`src/lib/clearline/data-mode.ts:42`), so Finance and Ops still see "Upload a file above to start."

**Diagnosis.** The sample org was created (row written, 0/98) and then left unbuilt, or its first `setup` unit fails on every step. The UI has no server-side resumption and no visible failure state outside the operator console. Separately, the empty uploads list is structural for sample companies.

To confirm in the affected environment, run `select units_done, finished_at, lease_until from sample_companies` and look for `sample_company_*` audit events.

---

## 4. Claims check

| Claim | Verdict | Evidence |
|---|---|---|
| Never holds or moves money or tokens | **VERIFIED for the merchant product, with a caveat** | Ethereum reader allows only read RPC methods (`chain/ethereum.ts:3-4,18,75`). No `sendRawTransaction`/`signTransaction`/wallet code in `src/`. `privateKey` appears only for Ed25519 pack signing (`server/integrity/signing.ts:20-47`) and archive signing (`privacy/archive.ts:90`). `ACTION_PERMISSION` states "no payment execution in this build" (`authz.ts:104-108`). Footer: "nothing here moves money or tokens" (`layout.tsx:69`). No dependency such as ethers or tronweb (`package.json:45-64`). Caveat: the legacy `/pay/[publicId]` page renders a pay-to address and an EIP-681 QR for payers (`src/app/pay/[publicId]/page.tsx:1-20`). It requests funds but holds no keys. Ledger posting writes Payments to Xero (`ledger-posting.ts:24-30`); that is a book entry, not a money movement. |
| Provider status is a claim, not proof | **VERIFIED** | `adapters/provider-export.ts:4` ("A provider status is a CLAIM"); `statusClaim` field; footer copy at `layout.tsx:69`; batch timeline "Provider report, not proof" (`merchant-ui.ts:287`) |
| Sample data always labelled fictional | **VERIFIED (UI and DB)** | `SAMPLE_COMPANY_LABEL = "Sample · fictional data"` (`lib/clearline/sample/labels.ts:6`), rendered on every merchant page through `DataChip` (`layout.tsx:59`; `ui.tsx:52-56`) plus the footer (`layout.tsx:69`). DB triggers forbid signing and daily roots for sample orgs (`drizzle/0098_sample_company.sql:75-93`). |
| Uploads deleted after 90 days | **VERIFIED in code; the schedule depends on deployment** | `DEFAULT_RETENTION_DAYS = 90` (`server/uploads.ts:37`), changeable per org (`:220-222`, `:593`). `purgeExpiredUploads` (`:656`) and `upload-retention.ts`. Worker retention job, daily per org (`server/jobs.ts:82-87`), runs only when `DATABASE_RETENTION_URL` is set (`scripts/jobs/worker.ts:57`). `scripts/jobs/retention.ts` (24 h). Staging cron 03:10 SGT (`ops/do/app.staging.yaml:65-73`). Not scheduled on Vercel (`vercel.json`). Whether production runs it is an ASSUMPTION. |
| Self sign-up exists | **VERIFIED (flagged)** | `/control/sign-in/create-account` (`page.tsx:14-20`), gated by `CLEARLINE_SELF_SIGNUP=1` (`server/self-serve/platform.ts:18`; `server/auth-route.ts:36,62`); otherwise a 404 |
| Header: org switch | **VERIFIED (conditional)** | `HeaderOrgSwitcher` renders only when there is more than one membership (`control/HeaderOrgSwitcher.tsx:7-10`; `layout.tsx:51`) |
| Header: ⌘K search | **VERIFIED** | `CommandPalette` (`layout.tsx:52`), `isPaletteKey` (`ui/logic.ts:90`), search API `/api/control/merchant/search` |
| Header: notifications | **VERIFIED (as a text link with a count, not an icon menu)** | `layout.tsx:56` |
| Header: "Sample · fictional data" badge | **VERIFIED** | In the data-notice aside below the header (`layout.tsx:59`), not inside the header bar |
| 2,000+ automated tests | **VERIFIED as declarations** | About 3,338 vitest `it`/`test` declarations in 306 files plus about 232 Playwright tests in 46 specs (see §2). The executed pass count is not provable offline. |
| TRON and Ethereum | **VERIFIED** | Enabled networks (`merchant/config.ts:7-11`). Polygon, Solana, Arbitrum, TON and Base are typed but disabled (`types.ts:35`). |
| USDT and USDC | **VERIFIED, with a qualification** | USDT on TRON; USDC and USDT on Ethereum (`config.ts:18-25`). There is no USDC on TRON. |
| Settles to SGD or USD | **Partly: code also has AED** | `FiatCurrency = "SGD" \| "USD" \| "AED"` (`types.ts:36`; `config.ts:5`). The sample company includes the AED entity `NW-AE` (`sample/pack/index.ts:40`). |
| Roles: Admin, Finance, Payment Operations, Approver, Auditor (read-only) | **VERIFIED, with extras** | `ROLE_LABELS` (`authz.ts:12-21`) also has Viewer, Provider Admin and Provider Ops. The Auditor has only `audit_download` (`authz.ts:93`), sees only the Audit page (`merchant-nav.ts:48`), and its grants expire within 90 days at most (`drizzle/0078_auditor_role.sql:29,39`; `server/auditor.ts:23`). |
| Xero export preview; nothing posts automatically | **VERIFIED for "automatically". Posting itself exists.** | Accounting page shows proposals as "Pending sign-off" (`accounting/page.tsx:70`). Journal drafts CSV (`month-end/page.tsx:125`). Finance can click "Post to Xero": payments are posted and the manual journal is written as a draft (`ledger-posting.ts:24-30`), only after posting rules are signed. Sandbox-only banner (`ledger/page.tsx:62`). |
| QuickBooks | **Read connection and CSV only** | Poster "not built at all and refuses" (`accounting/post/poster.ts:6-7`). No draft journals (`ledger/page.tsx:81`). CSV journal draft (`month-end/page.tsx:126`). |
| Ingest camt.053/054, MT940, CSV, provider exports | **VERIFIED** | `ingest/bank/camt053.ts`, `camt054.ts`, `mt940.ts` (also `mt942.ts` and `bai2.ts`); `ingest/csv.ts`, `xlsx.ts`, `json.ts`; generic mapped provider export (`adapters/provider-export.ts`) |
| Triple-A provider exports | **ASSUMPTION** | No "triple-a" or "triplea" string anywhere in `src/`; only generic mapping templates |
| Per-tenant keys / KMS envelope encryption | **VERIFIED (local KMS); hosted KMS is an ASSUMPTION** | `org_data_keys` (`drizzle/0083_org_data_keys.sql:1-21`); AES-256-GCM with AAD per org/table/column/row (`server/crypto/envelope.ts:4-16`). `kmsFromEnv` instantiates only `LocalKms` from `CLEARLINE_KMS_KEYS` (`crypto/kms.ts:134-137`). `HostedKmsAdapter` (`:106`) is never instantiated. Encryption is off when no key is set. |
| Field-level encryption of wallet addresses | **VERIFIED** | `server/crypto/fields.ts:44-55`: deposit addresses, chain_transfers, address_facts, chain_reads, ledger_invoices |
| Field-level encryption of bank accounts | **ASSUMPTION / not as stated** | Bank accounts store only a masked `account_last4` (`drizzle/0039_bank_accounts.sql:12,21`). Not encrypted, and there are no full numbers to encrypt. |
| Immutable audit log | **VERIFIED** | Append-only triggers (`drizzle/0001_security.sql:69-74`) plus a per-org SHA-256 hash chain (`drizzle/0092_audit_hash_chain.sql:1-30`) and daily Merkle roots (`0093`) |
| Tenant-isolation tests | **VERIFIED** | `tests/control/merchant-security.test.ts:56,72`, `entity-scope.test.ts` and others; run in CI job `control-db` |
| Dependency and secret scanning in CI | **VERIFIED** | `.github/workflows/security.yml`: `dependency-audit` (`npm audit` plus gate), `secret-scan` (diff and tree), weekly cron |
| Matching: probabilistic scoring / likelihood ratios | **Not found (ASSUMPTION if claimed)** | The merchant engine is deterministic and rule-based (`match.ts:1-5`). No "likelihood" or score anywhere in `src/`. |
| High/Medium/Low confidence | **Only High/Medium, and only in the legacy investigation engine** | `Confidence = "High" \| "Medium"` (`src/lib/types.ts:36`). Exact ledger match gives High, otherwise Medium (`lib/engine/rules.ts:46,195`); the winner is the first High, then Medium (`engine/run.ts:38-39`). There is no "Low". The merchant engine instead returns the decisions matched, matched_with_difference, suggested_for_review and exception, each with a rule ID. |
| Batch / subset-sum matcher | **VERIFIED for invoice splits only** | `suggestSplit` (`merchant/allocations.ts:89-125`) runs a bitmask subset-sum over at most 10 (`MAX_SPLIT_INVOICES`, `:23`) open invoices with the same reference prefix, issued from 90 days before to 1 day after (`:25-26`). It picks the closest total within the band, then the fewest invoices, and only ever suggests (`M4.split.sum`). Settlement batches are linked by provider payment ID, never by amount, and tie exactly to the cent (`bridge.ts:125-170`). |
| Amount tolerance model | **Fixed % and fixed amount, plus typed fee and FX explanations** | Band = larger (default) or smaller of `tolerancePct` in bps (default 50 bps = 0.5%) and `toleranceAbsMinor` (default 500 = 5.00; AED 20.00) (`config.ts:30-43`; `match.ts:375-378`; `drizzle/0015_tolerance_larger_of.sql`). Before the band check, differences are typed: `sender_side_fee` within `senderFeeBoundBaseUnits` when the provider claims paid (`match.ts:356`), under- and overpayment (`:358-361`), `requote_after_expiry` and `rate_difference` (`:366-371`). Within the band but above `writeoffThresholdMinor` gives suggested_for_review (`:382-383`). The tolerance is not derived from the fee or FX itself. |

---

## 4b. Gaps against the target design

| Target item | Status | Evidence |
|---|---|---|
| Left navigation with groups | **Missing** | `MerchantNav` is a flat list of 17–20 links with no groups (`components/merchant/Nav.tsx:19-23`; `merchant-nav.ts:7-25`) |
| Period selector in the top bar | **Missing** | Each page has its own `EntityMonthForm` GET form (`components/merchant/EntityMonth.tsx`), used in month-end, evidence, accounting and ledger. Nothing in the header (`layout.tsx:41-58`). |
| "What was known when" timestamp | **Partial** | `dataAsOf` and a per-source `FreshnessStrip` on overview, daily, payments and month-end (`components/merchant/freshness.tsx`; `merchant-ui.ts:194-209`). Not global, and not an as-of replay. |
| Right evidence drawer | **Missing** | No drawer component; evidence lives on detail pages |
| EvidenceRail (five nodes) | **Missing** | Closest is `Chain/Provider/Bank/LedgerChip` plus `EvidenceChip` (`merchant/ui.tsx:103-123`) |
| CostWaterfall | **Missing** | The batch bridge (gross − fees − refunds = net) is shown as a table (`batches/[id]`) |
| ConfidenceMeter with reasons | **Missing** | No confidence in the merchant engine. Reasons exist as `attention.reason` and `nextStep`. |
| CompletenessMeter | **Missing** | Only the Get-started "N of M steps" (`getting-started/page.tsx:53`) |
| HashPill with explorer links | **Exists as `Mono`** | `components/ui/Mono.tsx` with `explorerUrl` for tronscan and etherscan (`ui/logic.ts:48-65`). Not named HashPill. |
| AuditTrail component | **Partial** | `AuditTable` on Admin (`merchant/admin-tables.tsx`) and the payment timeline. No reusable per-object trail. |
| Exceptions shortcuts J/K/A/R/N/E/? | **Partial** | j/k/Enter/a/e/? exist (`ui/logic.ts:94-104`; `exceptions-queue.tsx:46,75-76`). R and N are missing. Approve has no key by design. |
| Bulk actions with undo | **Missing** | No multi-select or bulk in the merchant UI. "Undo" exists only as an optimistic-update rollback on failure (`merchant/forms.tsx:75-77,112-115`). |
| Batch matching view with candidate combinations | **Missing** | `suggestSplit` returns only the single best set (`allocations.ts:107-114`); `/allocations/[paymentId]` shows that suggestion and an editor, not alternatives |
| Upload stepper with format detection and validation report | **Partial** | Sniffing (`ingest/sniff.ts:105`), decimal and date detection hints (`upload-forms.tsx:387,397`) and a validation report section (`uploads/[id]/page.tsx:128-146`). No visual stepper component. |
| Auditor mode with expiring access | **Exists** | Auditor role, grants of at most 90 days (`0078_auditor_role.sql:29,39`), a single Audit page (`merchant-nav.ts:48`; `audit/page.tsx`), the check at `server/auditor.ts:23` |
| Evidence pack with content hash (PDF+CSV+JSON) | **Exists** | Each format hashed and audited (`merchant-ui.ts:812-816`); signed ZIP with manifest SHA-256s and Ed25519 (`integrity/pack.ts:13-17,66-69`); evidence page offers pdf/csv/json (`evidence/page.tsx:30`) |
| 90-day deletion proof log | **Partial, backend only** | `retention_runs` table with counts per pass (`drizzle/0082_privacy_retention.sql:71-86`), `merchant_deletions` (`:12-40`), audit-chain erasure links (`0092:27-29`). Not surfaced in any UI (no reference under `src/app` or `src/components`). |
| Demo guided tour | **Partial (demo build only)** | `PresenterGuide`, a 13-step side panel shown only in the demo build for demo orgs (`components/merchant/PresenterGuide.tsx`, via `DemoBar`). None for sample companies or live users. |

---

## 5. Regulation and source status

The research pass could open only `mas.gov.sg`. These hosts were blocked by this environment's network policy, so their sources are **not verified**: bis.org, ifrs.org, iso20022.org, ethereum.org, developers.tron.network, fireblocks.com, doi.org, sso.agc.gov.sg.

| Point | Status |
|---|---|
| MAS Notices PSN01 / PSN02 (AML/CFT for payment services), issued 2 Apr 2024, last revised 30 Jun 2025, effective 1 Jul 2025 | VERIFIED on mas.gov.sg |
| Payment Services Act 2019, passed 14 Jan 2019 | VERIFIED on mas.gov.sg |
| MAS response on the stablecoin regulatory framework (P009-2022), 15 Aug 2023 | VERIFIED on mas.gov.sg |
| MAS consultation P015-2026, 1 Sep 2026, closed 16 Oct 2026; no response published by 13 Dec 2026 | VERIFIED on mas.gov.sg. It is a proposal, not law. |
| The source pack's paper is BIS Working Paper 1385, "Competing rails for cross-border payments" (Du, Huang, Scharfstein, 2026) | ASSUMPTION: bis.org blocked |
| Fireblocks acquired TRES Finance (Jan 2026) | ASSUMPTION: secondary sources only |
| Fellegi–Sunter (1969), Brier (1950), IFRIC agenda decision on holdings of cryptocurrencies (June 2019), ISO 20022 message versions, chain finality figures | ASSUMPTION: from memory; hosts blocked |

Whether any MAS notice applies to Clearline itself, which holds no funds, is for a Singapore lawyer to decide. The notices bind licensed payment-service providers. They may matter to Clearline's customers, not to Clearline directly. **[LAWYER]**

## 6. What could embarrass us in a bank's technical review

1. **Unsupported claims.** These are not in the code: "Triple-A exports" as a named adapter, a hosted KMS (only a local key ring is wired), "bank account encryption" (only the last 4 digits are stored, in plain text), USDC on TRON, and probabilistic or "High/Medium/Low" confidence in the merchant engine. Remove each one or qualify it before any deck or call.
2. **90-day deletion is not scheduled on Vercel.** The code exists and staging runs it daily. Production depends on the worker having `DATABASE_RETENTION_URL`. Prove it with a `retention_runs` row from production, or stop saying it.
3. **"Nothing is posted" vs "Post to Xero".** The month-end page says no ledger is posted to, but Finance can post to the Xero sandbox. Fix the copy.
4. **Broken `/verify` link** on month-end and payment detail. A reviewer who clicks "verify this pack" gets a 404.
5. **"0 of 98 steps" sample company.** A prospect invited to an unfinished sample company sees a half-built workspace. The cause is in §3(d): no server process drives the build. The fix is in the 30-day plan.
6. **Five chip systems** with conflicting words ("Suggested for review" vs "Needs review") and rule IDs on six screens. A controller will ask which word is true.
7. **No root error page.** An unexpected error outside the merchant shell shows Next.js's default page.
8. **Test count.** "2,000+ tests" is true as declarations (about 3,570). Say "declared", or quote a CI run's executed count.

## 7. Update for master prompt v2 (Azure), 14 Dec 2026

Checked against `origin/v1/integrated` at 8e99dd0. Sections 0 to 6 above are kept as written on 13 Dec. This section supersedes them where they disagree.

### 7.1 PR status

| PR | State | CI on head |
|---|---|---|
| #265–#271 | Merged by the founder, 14 Dec 05:55–06:20 UTC | 14/14 green before merge |
| #282 (this audit and the first plan) | Merged by the founder, 14 Dec 06:20 UTC | 14/14 green |
| #272–#277 (UX 1/6 to 6/6) | Open, draft | 14/14 green each |
| #279 (tokens), #280 (THEORY.md), #281 (wireframes) | Open, draft | 14/14 green each. #279 and #281 still carry the teal Ledger palette until the Azure commits are pushed. |
| #278 (playbook fixes, not part of this series) | Open | 1 failing check. Not investigated here. |

**VERIFIED** with `gh api` on 14 Dec. The v2 merge order (#271 → #265–#270 → #279 → #281 → #280 → #282) was overtaken: #282 merged before #279–#281. Nothing breaks because of that; #279 and #281 only add files.

### 7.2 Every green, teal, olive or brown colour on the base branch

The rule is the v2 palette lint: hue 60–190° with saturation above 15% is green or teal; hue 15–50° with lightness below 45% is brown or olive. The brief says 170°; the lint uses 190° so that the old teal #0E7C7B (hue 180°) is caught. This is recorded as a deviation in the Azure design notes. **VERIFIED** by running the lint rule over `src/`, `public/` and `docs/design/` at 8e99dd0: 26 uses in 4 files.

| Where | Value | Kind | What it is |
|---|---|---|---|
| `src/app/globals.css:27` | #6b4400 | brown | `--cl-notice-fg`, light |
| `src/app/globals.css:30` | #0d6a47 | green | `--cl-st-matched-fg`, light: green for "matched", which v2 forbids |
| `src/app/globals.css:31` | #def3ea | green | `--cl-st-matched-bg`, light |
| `src/app/globals.css:34` | #774b00 | brown | `--cl-st-review-fg`, light |
| `src/app/globals.css:46` | #13615a | teal | `--cl-ev-two-person-fg`, light |
| `src/app/globals.css:47` | #e1f2ef | teal | `--cl-ev-two-person-bg`, light |
| `src/app/globals.css:74`, `:121` | #2e2410 | brown | `--cl-notice-bg`, dark (two theme blocks) |
| `src/app/globals.css:76`, `:123` | #5fd3a6 | green | `--cl-st-matched-fg`, dark |
| `src/app/globals.css:77`, `:124` | #0b2a22 | green | `--cl-st-matched-bg`, dark |
| `src/app/globals.css:81`, `:128` | #2b2210 | brown | `--cl-st-review-bg`, dark |
| `src/app/globals.css:92`, `:139` | #70d6c7 | teal | `--cl-ev-two-person-fg`, dark |
| `src/app/globals.css:93`, `:140` | #0c2926 | teal | `--cl-ev-two-person-bg`, dark |
| `src/app/clearline/tokens.css:56` | #146C43, #E4F4EA | green | `--cl-success`, `--cl-success-bg`: green for success, which v2 forbids |
| `src/app/clearline/tokens.css:57` | #8A5300 | brown | `--cl-warning` |
| `src/lib/clearline/merchant/reconstruct/render.ts:39` | #8a6d00, #3d3000 | olive | inline CSS for the reconstruction report's label |
| `src/lib/clearline/merchant/reconstruct/render.ts:46` | #11612b | green | `.ok` text in the same report |
| `src/lib/clearline/demo/world.ts:40`, `:44` | #2F5D62 | teal | the fictional provider's white-label brand colour and logo |

Not on the base branch, but in open PRs: #279 and #281 add the teal Ledger palette (`--ld-accent` #0E7C7B and its tints, matched #15803d, dark teals #2dd4bf, #5eead4, #7dd3c8, and amber #b45309), 26 uses in their token file. The Azure commits replace that file outright. #272–#277 add no green, teal or brown (**VERIFIED**: the lint run over each PR's changed files).

How they go: the Azure token PR lands the lint with these 26 as a frozen baseline, so CI fails on any new one and on any stale baseline entry. A follow-up PR maps the `--cl-*` status tokens onto Azure (matched → azure, review → orange marks on ink text, notice → violet), changes the report CSS and the demo provider's brand, and empties the baseline. Until then the old pages keep the old colours. **ASSUMPTION**: the demo provider's white-label colour falls under the rule, since it is shown in the product.

### 7.3 Fonts

Both token files name "Inter" first (`src/app/globals.css:196`, `src/app/clearline/tokens.css:82`), but no font file is loaded: there is no `@font-face`, `next/font` or font link anywhere in `src/` or `public/`. **VERIFIED** by grep. Every user therefore sees the system font: San Francisco on Apple, Segoe UI on Windows. The mono stack names "JetBrains Mono" (`src/app/globals.css:197`), also not loaded. v2 asks for Inter with tabular figures and IBM Plex Mono for hashes only. Self-hosting both (licence: SIL Open Font License, **ASSUMPTION**, to be checked on the font files themselves) is in the plan, week 2.

### 7.4 The four embarrassments: where each fix is

| # | Problem | Fix | State |
|---|---|---|---|
| 1 | "Post to Xero" sits beside "nothing posts automatically" | Posting is off unless the server sets `CLEARLINE_XERO_POSTING=1`, enforced in the server action (403 `POSTING_DISABLED`). The Ledger page shows a preview of the journal lines only. | Committed on `fix/xero-preview-only`, 17 posting tests pass; PR to open |
| 2 | `/verify` returns 404 | Both links point to `/control/verify`; a new test fails on any internal `href` with no page behind it | Committed on `fix/verify-link`; PR to open |
| 3 | 90-day deletion not scheduled on Vercel | Daily Vercel cron at 19:10 UTC runs the existing retention pass; refuses with 503 and an error event without `DATABASE_RETENTION_URL`; Admins see recent runs on Settings | Committed on `feat/retention-cron`; PR to open. Needs the founder to set `DATABASE_RETENTION_URL` on Vercel. |
| 4 | Sample company stuck at "0 of 98 steps" | Server-side build, idempotent and leased, with a visible failure state; unfinished sample companies cannot be invited to | In progress on `fix/sample-company-server-build` |

Draft journals written to Xero ("Write as a DRAFT journal") are not gated by fix 1. They are unposted drafts in Xero, but still a write. Whether to gate them too is a founder decision. Decided 16 Dec 2026: gate them (PLAN_30_DAY.md D6, #290).

### 7.5 What is still true from §6

Items 1 (unsupported claims: Triple-A adapter, hosted KMS, bank-account encryption, USDC on TRON, probabilistic confidence), 6 (five chip systems), 7 (no root error page) and 8 (test count wording) are unchanged. Decision D5 in the plan removes the claims.

## 8. Update for master prompt v3 ("WOW"), 17 Dec 2026

Checked against `origin/v1/integrated` at 08d456b. Sections 0 to 7 stay as written. This section supersedes them where they disagree.

### 8.1 Open PRs and CI

| What | State | Source |
|---|---|---|
| Open PRs on the repository | 182, all draft or older work. None of them is part of the v3 series. | **VERIFIED**: `gh api .../pulls?state=open`, 17 Dec |
| v2 series: #279–#291 | All merged by the founder, 14–17 Dec. Each was 14/14 green before merge. | **VERIFIED**: `gh api .../pulls/<n>` |
| Older drafts still open: #272–#277 (UX 1/6–6/6), #278, #227, #220 (playbooks), the w1 stack #190–#215 and about 20 others | Not touched by v3. Several are superseded by merged work. Closing them is the founder's call, since we never close or delete. | **VERIFIED** list; "superseded" is an **ASSUMPTION** from titles |
| v3 PRs so far | #292: first timed run on the synthetic month | this session |

The base branch has no CI run of its own on 08d456b: CI runs on pull requests, and the only check on the merge commit is the Vercel preview comment. **VERIFIED**.

### 8.2 The six test-month issues

| Issue | Fix | State |
|---|---|---|
| B-02 FX rates exported to fewer decimals | #265 | Merged 14 Dec |
| B-04 bank lines tied by free text | #266 | Merged 14 Dec |
| B-01 status words missing from mapping | #267 | Merged 14 Dec |
| B-03 partial batch tie-out | #268 | Merged 14 Dec |
| B-05 unclaimed deposits | #269 | Merged 14 Dec |
| B-14 large upload limit message | #270 | Merged 14 Dec |

The 9 Dec test-month report itself is not in `docs/`. It is referenced from the matching-engine eval notes in `team/`. **VERIFIED** by grep.

### 8.3 The four embarrassments

| # | Problem | Fix | State |
|---|---|---|---|
| 1 | Posting to Xero shown beside "nothing posts automatically" | #284: posting off unless `CLEARLINE_XERO_POSTING=1`. #290: draft journals are blocked too. | Merged |
| 2 | `/verify` 404 | #283 plus an internal-link test | Merged |
| 3 | 90-day deletion not scheduled | #285: daily cron with an Admin-visible deletion record | Merged. Needs `DATABASE_RETENTION_URL` set on Vercel by the founder. Whether it is set is not checked here (no Vercel access). |
| 4 | Sample company stuck at "0 of 98 steps" | #288: server build. #291: built by a named service account. | Merged |

### 8.4 Inventory for v3 (what exists and what it maps to)

| v3 asks for | What exists | Label |
|---|---|---|
| Connector interface `SourceAdapter { discover(), fetch(period), normalise() }` | A shared adapter contract (`src/lib/clearline/merchant/adapters/common.ts`): sources that fail are reported, bad rows are rejected with a row number, duplicates are handled, and order does not matter. It has a conformance test (`tests/clearline/merchant/adapter-conformance.test.ts`). It has `fetch` and `normalise` steps but no `discover` step and no period argument. Mapping in `docs/ARCHITECTURE.md` §4. | **VERIFIED** |
| Chain adapters | Ethereum, Tron and Solana readers in `src/lib/clearline/merchant/chain/`, with finality, provider fallback and recorded responses for tests | **VERIFIED** |
| Token allowlist | `src/lib/clearline/merchant/chain/check.ts`: USDT and USDC on Ethereum, USDT on Tron. Decimals come from the allowlist and amounts use bigint. Counterfeit tokens, the wrong network and unfinalised transfers are classified. | **VERIFIED** |
| Address-poisoning check | `src/lib/clearline/merchant/poisoning.ts`. It compares the first and last 4 characters. | Code **VERIFIED**. The 4-character window is an **ASSUMPTION**. |
| Issuer freeze/blacklist check | Only in the older investigation engine (`src/lib/engine/context.ts`). **Missing from the merchant engine.** | **VERIFIED** gap. Next code PR. |
| Bank statements | camt.053, camt.054, MT940, MT942 and BAI2 parsers in `src/lib/clearline/ingest/bank/` | **VERIFIED** |
| Provider API pull and webhooks | `src/lib/clearline/provider-api/` | **VERIFIED** |
| USDC on Tron | Not supported, on purpose. Circle ended it. See `docs/DECISIONS.md`. | **VERIFIED** in code. The reason is from Circle's public notice. |
| Replay set of real public transfers | Not built. It needs founder decision F4 and network access to a chain data provider. | Blocked |
| Synthetic benchmark | `npm run eval:timed-run` (#292): 1,960 fictional orders, 0 false matches, 0 false auto-closes | **VERIFIED**. Synthetic only. |
| Legal and tax status of posting rules | Still waiting for an accountant to sign off. [LAWYER] [ACCOUNTANT] | Open |
