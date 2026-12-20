# v4 repo audit (Step 1 of the founder's v4 brief)

Written 21 Dec 2026 (SGT) against `origin/v1/integrated` at `4f37add2`. Read-only: nothing in `src/` changed in this PR. Paths are relative to the repo root.

**Short answer.** Most of the engine the brief asks for already exists and is tested: chain readers for Ethereum, Base, Arbitrum, Polygon, Tron and Solana with finality and reorg handling, a rule-first matching engine with plain-English reasons and High/Medium/Low confidence, an exception queue with owners, a double-entry journal and Xero/QuickBooks/NetSuite layer behind approval, a hash-chained audit log, evidence packs, auditor access, self sign-up, roles and a command palette. We **keep all of it**. What is missing is mostly (1) the approved navy look and the brief's screen and nav structure, (2) a few engine fields (confidence on every row, written-off status, SLA age, a visible "Audit log verified" check), (3) continuous Base log ingestion with a saved cursor, and (4) the customer-facing API keys, signed outbound webhooks and the demo workspace in `/control`. So the order stays: M3 (look and screens) first, filling small M2 gaps as the screens need them.

## 1. What exists (and what we keep)

| Area | Where | Verdict |
|---|---|---|
| App framework | Next.js 15 + TypeScript, Postgres via drizzle (115+ migrations, row-level security per tenant: `src/server/tenant.ts`) | Keep. The brief asks for exactly this. |
| Pilot deployment gate | `deploymentGate` in `src/middleware.ts` (pilot serves only `/control/**`) | Keep, untouched. Every v4 screen lives under `/control`. |
| Chain readers (read-only) | `src/lib/clearline/merchant/chain/`: `ethereum.ts` (any EVM chain, `eth_getLogs` + receipts, read-only method allow-list), `tron.ts`, `solana.ts` (SPL `transfer`/`transferChecked`), `networks.ts`, `finality.ts`, `freeze.ts` (issuer freeze), `fallback.ts` (second source) | Keep. Already reads Ethereum, Base, Arbitrum, Polygon, Tron, Solana. No signing method exists. |
| Finality + reorgs | `finality.ts` (finalized checkpoint on Ethereum, solidified block on Tron, per-network depth floor in `network_config` + `CLEARLINE_CHAIN_<NETWORK>_CONFIRMATIONS`), reorg detection in `src/server/chain-verify.ts` (audit entry `merchant_chain_reorg_detected`), `drizzle/0090_chain_finality.sql` | Keep. Maps to brief §2. |
| Amounts | bigint base units + decimals (`src/lib/decimal.ts`, `merchant/amounts.ts`), raw responses kept in `chain_reads` (append-only, partitioned) | Keep. Never floats. |
| Matching engine | `src/lib/clearline/merchant/`: `reconcile.ts`, `match.ts` (identity → reference → checks → explained tolerance), `allocations.ts`/`split.ts` (1:N), `bridge.ts` (N:1 settlement batches), `explain.ts` (plain-English reasons), `poisoning.ts` (address poisoning), `suggest-fix.ts` | Keep. 5,000-payment benchmark, 0 false auto-closes (`docs/MATCHING_EVALS.md`). |
| Exceptions | `recon_exceptions` (owner role + owner user, reason, next step, status open / in_review / resolved), notes (`recon_exception_notes`), write-off via two-person approval (`writeoff_proposals`), bulk assign | Keep; extend (see gaps). |
| Accounting | `src/lib/accounting/` (engine, posting rules, `providers/xero.ts`, `quickbooks.ts`, `netsuite.ts`, `post/poster.ts`), journal proposals that balance, `CLEARLINE_XERO_POSTING` off by default | Keep. Real posting stays off until F2. |
| Audit trail | Hash-chained audit events (`drizzle/0092_audit_hash_chain.sql`, `src/lib/clearline/integrity/audit-chain.ts` `verifyAuditChain`), evidence ledger, signed evidence ZIP, month-end pack PDF/XLSX (`src/server/month-end-pack.ts`) | Keep. Add the visible check. |
| Access | better-auth with MFA/passkeys, self sign-up (`src/server/self-signup/`), roles Admin, Payment Ops, Finance, Approver, Viewer, Auditor (+ provider roles) in `src/server/authz.ts`, auditor month grants, rate limits (`src/server/rate-limit.ts`) | Keep. Role filtering of the nav is reused as is. |
| Jobs | DB job queue + worker (`src/server/jobs.ts`, `scripts/jobs/worker.ts`), chain-check jobs (`drizzle/0104`) | Keep. |
| Sample company | `src/server/sample-company/` (fictional merchant, synthetic chain data) | Keep as the seed for the v4 demo workspace (M4). |
| UI kit | `src/components/ui/` (CommandPalette ⌘K, tables, chips, drawer pieces), Inter + JetBrains Mono already self-hosted via `@fontsource`, theme toggle (`src/lib/theme.ts`), palette lint (`src/lib/design/palette-lint.ts`) | Keep the components; restyle with the approved tokens. |
| Old surfaces | `/clearline/*` (synthetic console, has a `/clearline/trial` page and an OpenAPI sandbox at `/clearline/docs`), `/funding`, `/requests`, etc. | Not served by the pilot. Left alone; pieces are reused where useful (OpenAPI sandbox for M5). |

## 2. What we replace, and why

| Replace | With | Why |
|---|---|---|
| The 20 Dec "white top bar / azure accent" plan (L1–L8) and the midnight-sidebar D1–D7 plan, including the unmerged D4 drawer PRs | The approved v4 mockups: navy top bar + navy section sidebar, dark (deep navy) by default | Founder decision 21 Dec (see `docs/DECISIONS.md`). D4 drawer code is reused inside the new Transaction detail panel. |
| The current 18-item flat merchant nav (`src/server/merchant-nav.ts`) | WORKSPACE (Overview, Transactions, Invoices, Reconciliation, Exceptions) · ACCOUNTING (Journal, Reports, Integrations) · SETUP (Wallets, Developers, Settings) | The brief's screen list. Every existing page is mapped below; nothing becomes unreachable and role filtering is unchanged. |
| Design tokens in `globals.css` / `merchant/theme.ts` | The mockup tokens from `clearline-design-source.py.txt` | So the built app matches the approved screens. |

Nothing in the engine, chain readers, accounting or access layers is being rewritten.

## 3. Existing /control pages → v4 nav

| v4 nav item | Existing page(s) it takes over |
|---|---|
| Overview | `/control/merchant/overview`, Daily report (`/control/merchant`), Close cockpit (`/month-end`, reachable from Overview and Reports) |
| Transactions | `/control/merchant/payments` and `/payments/[orderId]` (detail becomes the side panel) |
| Invoices | new list over the existing `invoices` table (today invoices show only inside payments) |
| Reconciliation | `/control/merchant/allocations/[paymentId]`, `/batches`, `/batches/[id]`, `/runs`, `/approvals` |
| Exceptions | `/control/merchant/exceptions`, `/exceptions/[id]` |
| Journal | `/control/merchant/ledger`, `/posting-rules` |
| Reports | `/control/merchant/month-end`, `/evidence`, `/accounting` (export), `/pilot` |
| Integrations | `/control/merchant/connect`, `/uploads`, `/uploads/[id]` |
| Wallets | wallets section of `/setup` / `/settings` (entity wallets, `drizzle/0114`) |
| Developers | new (M5); provider API connections from `/connect` link here |
| Settings | `/control/merchant/settings`, `/admin`, `/access-review`, `/audit`, `/notifications`, `/getting-started` |
| Provider console | `/control/merchant/provider/*` keeps its own nav for provider roles |

## 4. Brief requirement → code or gap

| Brief | Status | Gap to build (milestone) |
|---|---|---|
| §1 EVM via viem, ERC-20 Transfer logs | Partly: hand-rolled read-only JSON-RPC reader with `eth_getLogs` over a time window, per check | Continuous Base USDC ingestion with a saved sync cursor, backfill and retry/backoff; use viem there for typed log decoding, reusing `finality.ts` and the reorg path (M1). Build decision B55. |
| §1 Tron (TronGrid), Solana SPL | Exists (`tron.ts`, `solana.ts`) | Same adapter interface + cursor (M7). |
| §1 token registry, verified contracts | Exists (`networks.ts`, with sources) | Re-verify each address against Circle/Tether docs when touched (every PR). |
| §1 offchain adapters + CSV | Exists (`merchant/adapters/`, uploads + mapping templates, provider API) | None now. |
| §1 idempotent on (chain_id, tx_hash, log_index) | Exists for verified chain facts (`chain_transfers`, `keep_chain_fact` trigger) | Ingestion table for M1 uses the same key. |
| §2 finality, configurable depth, reorg rollback, raw events | Exists | Expose depths in Settings + Wallets (M3b). Reorg rollback test for the M1 ingester. |
| §3 canonical ledger, double entry, multi-entity, USD/SGD/INR | Exists (entities, journal, FX sources) | None now. |
| §4 deterministic → tolerance rules, 1:1/1:N/N:1, plain-English reason | Exists; High / Medium / Low confidence is already a stated rule over the engine's decision (B8), review candidates carry a rank score (B10) | Show the confidence + one-line reason on **every** match row and suggestion (M2/M3b). |
| §4 below threshold → exception queue | Exists | None. |
| §5 exception types | Mostly (unidentified, under/over, duplicate, late, unknown wallet, wrong token/chain via checks) | Map to the brief's 8 names in one place (M2). |
| §5 owner, status, SLA age, comments, suggested resolution, bulk, saved views | Owner, notes, suggested fix, bulk assign exist; status is open / in_review / resolved | Add **investigating** label, **written off** status (from the existing two-person write-off), SLA age column, saved views (M2 + M3b). |
| §6 append-only, hash-chained audit log | Exists | **"Audit log verified"** check in the UI + tests on it (M2). |
| §6 evidence pack PDF + CSV per period | Exists (PDF/XLSX/ZIP) | Add the CSV variant (M6). |
| §7 Xero with approval, QBO/NetSuite stubs, reversible | Exists behind `CLEARLINE_XERO_POSTING` (off) | Sync log + reverse from Clearline's side in the Integrations screen (M6). Real posting off until F2. |
| §8 /v1 REST + OpenAPI | Sandbox only (`/clearline/docs/openapi.yaml`, test API) | Real `/v1` under the pilot, scoped API keys shown once and hashed, signed outbound webhooks with retry log (M5). |
| §9 sign-up, workspaces, invites, roles, MFA, rate limits, zod | Exists | Login/sign-up restyle (M3b). Security page exists (`/control/security`). |
| §10 job queue + sync-status panel | Queue exists | Per-connector sync panel (last block, lag, errors) on Integrations/Wallets (M3b/M1). |
| Design rules (navy, Inter + mono, no green/purple) | Fonts + palette lint exist; look is the superseded light plan | M3a shell, M3b screens. |
| Demo workspace (~300 transfers, 4 chains, ~200 invoices, "Sample data") | Sample company exists, smaller and not on Base/Solana | M4. |
| "Try with a real wallet" | Old `/clearline/trial` only; the chain readers can already list an address's incoming transfers | M4, inside `/control`, behind the existing per-account rate limit. |

## 5. Foundations M3 depends on

None missing. The engine data the screens need (payments, invoices, exceptions, journal, wallets, chain facts, audit chain) is already stored, so M3 goes first as the brief's order says. Engine gaps above are small and land next to the screen that shows them.
