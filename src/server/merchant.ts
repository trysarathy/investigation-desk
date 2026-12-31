import "server-only";
import { AGE_TARGET_MAX, AGE_TARGET_MIN } from "@/lib/clearline/merchant/exception-queue";
import { pilotEstimates } from "@/lib/clearline/merchant/pilot-estimates";
import { batchView, type BatchView } from "@/lib/clearline/merchant/batch-view";
import { bankAccountMatch } from "@/lib/clearline/merchant/bridge";
import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  IMPORTED_BANK_LINE_LABEL, fmtFiat, localDate, proposeJournals, reconcile,
  type BankEvidenceLevel, type BatchBridge, type Decision as MatchDecision, type FiatCurrency, type ReconcileInput,
} from "@/lib/clearline/merchant";
import { stableJson } from "@/lib/clearline/merchant/adapters";
import { differenceIdsFor, splitDifferences } from "@/lib/clearline/merchant/difference-rows";
import { exceptionRate, exceptionRateCounts } from "@/lib/clearline/merchant/exception-rate";
import { NEEDS_RATE_STATUS, minorOrNull, unknownFiat } from "@/lib/clearline/merchant/fiat-value";
import { closeCockpit, exceptionType, exceptionTypeLabel, queueRule } from "@/lib/clearline/merchant/close-cockpit";
import { duplicateOrders } from "./duplicate-payments";
import { signedResidual, type AttentionItem } from "@/lib/clearline/merchant/needs-attention";
import type { StatementLineInput } from "@/lib/clearline";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { recordApprovalStatement } from "./integrity/approval-statement";
import { anyOf, bulkInsert, setExcluded } from "./db/bulk";
import { correctionPeriod, lockedPayments } from "./period-close";
import { openRows } from "./crypto/fields";
import { can, type Permission } from "./authz";
import { Decision, IdempotencyKey, canonical, idempotent, serverAudit } from "./control";
import { MissingEntity, type IngestParts, loadReconcileInput, normRate, plain, plainForDisplay, writeIngested } from "./merchant-store";
import { queueWebhooks } from "./webhooks";
import { AccessDenied, inEntityScope, requireEntity, type TenantContext, withTenant } from "./tenant";
import { RequestRefused } from "./errors";
import { dataModeOf } from "./mapping-templates";
import { customersIn } from "./payment-payers";
import { fromNamesPayer, mayNamePayer } from "@/lib/clearline/merchant/tx-from";
import type { DataLabel } from "@/lib/clearline/data-mode";
import { REORG_EXCEPTION_PREFIX, orgDataMode, verifyChainForEntity, verifyClientFromEnv } from "./chain-verify";
import { usesUploadPipeline, isDataMode } from "@/lib/clearline/data-mode";
import { demoNow } from "@/lib/clearline/demo/clock";
import type { ChainBudget, VerifyChainClient } from "@/lib/clearline/merchant/chain";
import type { RunTrigger } from "./db/ops-schema";
import { MERCHANT_ENGINE_VERSION, RULE_SET_VERSION, closedOrders, errorCodeOf, newOutcome, outcomeKey, runCounts, runState, storedOutcome, type RunCounts } from "./runs";
import { stampAt, stampNow } from "./live-clock";
import { heldForRun, writeEvidencePlan } from "./evidence-ledger";
import { RECEIPT_EXCEPTION_PREFIX, explainedReceipts, receiptExceptionId, receiptRules } from "./receipts";
import { writeReceiptJournals } from "./receipt-journals";
import { sampleChainClientFor } from "./sample-company/chain";
import { queueChainChecks, type QueuedChainChecks } from "./chain-check-queue";
import { countPaymentTabs } from "@/lib/clearline/merchant/payment-tabs";
import { receivedBySymbol, usdValueOf } from "@/lib/clearline/merchant/received-amount";
import { walletLabeller } from "@/lib/clearline/merchant/wallet-labels";
import { ISO_DAY, inDayRange, walletMatches } from "@/lib/clearline/merchant/tx-wallet-period";
import { earliestTime, newestFirst } from "@/lib/clearline/merchant/tx-time";
import type { FxRate } from "@/lib/clearline/merchant/types";

/**
 * rc6 Merchant Reconciliation services. Every function takes a TenantContext built on the server from the session
 * and runs in one RLS-scoped tenant transaction. Read-only domain: nothing holds, sends, converts or settles money.
 * The engine decides matches; this layer persists them, adds permissions, idempotency, two-person write-off approval
 * and audit, and serves read models. Every output carries the organisation's data label (dataLabel).
 */

export { MERCHANT_ENGINE_VERSION };
export const PROVIDER_DAY_NOTE = "provider day = UTC";
/** rc7 phase 3b: every response carries the organisation's data label ("Your data" for a live merchant; the demo label for sample data only). */
const orgLabel = async (tx: Tx, orgId: string): Promise<DataLabel> => (await dataModeOf(tx, orgId)).label;
/** The JSON shape of an engine object (BigInt → decimal string), as persisted and served. */
export type Jsonified<T> = T extends bigint ? string : T extends readonly (infer U)[] ? Jsonified<U>[] : T extends object ? { [K in keyof T]: Jsonified<T[K]> } : T;

function require(ctx: TenantContext, p: Permission) {
  if (!can(ctx.role, p)) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
}
const tenantTx = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn);
const tenantRead = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn, { read: true });
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const inputSha256 = (input: ReconcileInput) => sha256(stableJson(input));
/**
 * Persisted ids are content-addressed: the engine numbers differences per order ("BK-25102.D1"), so the same engine id
 * can name a different difference once more data arrives. Appending under `<engine id>@<content hash>` keeps every
 * row immutable and deduplicates an identical rerun exactly.
 */
const contentId = (engineId: string, content: unknown) => `${engineId}@${sha256(canonical(plain(content))).slice(0, 10)}`;

/** Every stored difference id of these payments, with whether it is superseded. */
async function storedDifferenceIds(tx: Tx, orgId: string, orderIds: string[]) {
  const out = new Map<string, boolean>();
  if (!orderIds.length) return out;
  for (const r of await tx.select({ id: t.differences.id, supersededAt: t.differences.supersededAt }).from(t.differences)
    .where(and(eq(t.differences.orgId, orgId), anyOf(t.differences.orderId, orderIds)))) out.set(r.id, r.supersededAt !== null);
  return out;
}

/**
 * v1 phase 3: what a run ran on. A sha-256 per part of the input (invoices, quotes, transfers, bank lines …), and the
 * entity's uploads whose rows are stored (id, file type, content and validated-rows hashes, mapping template and
 * version). Ids and hashes only, never file contents or names.
 */
export async function inputManifest(tx: Tx, orgId: string, entityId: string, input: ReconcileInput) {
  const parts = Object.fromEntries(Object.keys(input).sort().filter((k) => k !== "label")
    .map((k) => [k, sha256(stableJson((input as unknown as Record<string, unknown>)[k] ?? null))]));
  const ups = await tx.select({ id: t.uploads.id, fileType: t.uploads.fileType, contentSha256: t.uploads.contentSha256, rowsSha256: t.uploads.rowsSha256,
    templateId: t.uploads.templateId, templateVersion: t.uploads.templateVersion }).from(t.uploads)
    .where(and(eq(t.uploads.orgId, orgId), eq(t.uploads.entityId, entityId), eq(t.uploads.status, "normalised"))).orderBy(asc(t.uploads.id));
  return { parts, uploads: ups, mappingVersions: [...new Set(ups.filter((u) => u.templateId).map((u) => `${u.templateId}@${u.templateVersion}`))].sort() };
}

/** v1 phase 3: the fingerprint of a stored decision's content (all but the input hash and the time it was computed). */
const recordSha = (r: { decision: string; decidingStep: number; ruleId: string; chain: object; provider: object; bank: object; ledger: object; explanation: object; engineVersion: string; bankEvidence: string; settled: boolean }) =>
  sha256(canonical({ decision: r.decision, decidingStep: r.decidingStep, ruleId: r.ruleId, chain: r.chain, provider: r.provider, bank: r.bank, ledger: r.ledger, explanation: r.explanation,
    engineVersion: r.engineVersion, bankEvidence: r.bankEvidence, settled: r.settled }));
const journalContentSha = (j: { entityId: string; pattern: string; lines: object; currency: string; evidenceRefs: object }) =>
  sha256(canonical({ entityId: j.entityId, pattern: j.pattern, lines: j.lines, currency: j.currency, evidenceRefs: j.evidenceRefs }));

/** v1 Phase 0.5: 'bank_authenticated' is reserved; nothing may store it until a bank connection exists (the database refuses it too). */
function storableEvidence(level: BankEvidenceLevel): "none" | "imported_two_person_confirmed" {
  if (level === "bank_authenticated") throw new Error("bank_authenticated is reserved: no bank connection exists");
  return level;
}

async function load(tx: Tx, ctx: TenantContext, entityId: string) {
  requireEntity(ctx, entityId);
  try { return await loadReconcileInput(tx, ctx.orgId, entityId); } catch (e) {
    if (e instanceof MissingEntity) throw new AccessDenied(404, "Not found.");
    throw e;
  }
}

/**
 * The entity and its policy row, and nothing else: for a read that needs only the entity's own facts (its currency,
 * its time zone). Not found, exactly as `load`, when either is missing.
 */
export async function entityOnly(tx: Tx, ctx: TenantContext, entityId: string) {
  requireEntity(ctx, entityId);
  const [ent] = await tx.select().from(t.merchantEntities).where(and(eq(t.merchantEntities.orgId, ctx.orgId), eq(t.merchantEntities.id, entityId)));
  const [pol] = ent ? await tx.select({ id: t.merchantPolicy.entityId }).from(t.merchantPolicy).where(and(eq(t.merchantPolicy.orgId, ctx.orgId), eq(t.merchantPolicy.entityId, entityId))) : [];
  if (!ent || !pol) throw new AccessDenied(404, "Not found.");
  return ent;
}

// ---------------------------------------------------------------------------------------------
// Ingestion and reconciliation
// ---------------------------------------------------------------------------------------------

/** Store adapter output for one entity (fictional or recorded data only). Facts are insert-only. */
export async function ingestAdapterOutput(ctx: TenantContext, entityId: string, parts: IngestParts, idempotencyKey: string, opts: { finalised?: (x: NonNullable<IngestParts["transfers"]>[number]) => boolean;
  /** v1/email-access: the sample company's simulated bank feed is stored as 'seed_fictional' (as the demo and rc6 seeds do). */ bankSource?: "seed_fictional" } = {}) {
  require(ctx, "merchant_reconcile");
  requireEntity(ctx, entityId);
  const key = IdempotencyKey.parse(idempotencyKey);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "merchant_ingest", entityId, parts: plain(parts) }, async () => {
    const written = await writeIngested(tx, ctx.orgId, entityId, parts, { chainSource: "recorded_fixture", ...(opts.finalised ? { finalised: opts.finalised } : {}), ...(opts.bankSource ? { bankSource: opts.bankSource } : {}) })
      .catch((e) => { if (e instanceof MissingEntity) throw new AccessDenied(404, "Not found."); throw e; });
    await serverAudit(tx, ctx, "merchant_data_ingested", "merchant_entity", entityId, `Ingested ${Object.entries(written).map(([k, v]) => `${v} ${k}`).join(", ") || "nothing new"}`, written);
    return { status: 200, body: { label: await orgLabel(tx, ctx.orgId), entityId, written } };
  }));
}

/** Options of a run. `ruleSetVersion` replaces the code's version only in tests (to show a rule change re-runs). */
export interface RunOptions {
  chain?: VerifyChainClient; /** The run's chain-read time budget (default DEFAULT_CHAIN_BUDGET; tests pass a small one). */ chainBudget?: ChainBudget; trigger?: RunTrigger; jobId?: string; ruleSetVersion?: string; /** The instant chain reads are made at (default: now; the demo clock for a demo organisation). */ now?: Date;
  /**
   * feat/chain-live: how a live organisation's chain is checked. "auto" (default): with CLEARLINE_CHAIN_LIVE=1 and no
   * client passed in, queue one chain-check job per payment and reconcile at once on the facts already stored (the
   * worker re-runs the reconciliation when the checks finish); otherwise read inline as before. "queue": always queue
   * (tests). "skip": no chain step (the worker's re-run after its checks).
   */
  chainChecks?: "auto" | "queue" | "skip";
  /** v1 phase 3: milliseconds per stage of this run, filled in for the caller (benchmarks, the worker's progress). */
  timings?: Record<string, number>;
  /** v1 phase 3: called as each stage starts (the worker records it as the job's progress). Stage names only. */
  onStage?: (stage: RunStage) => void | Promise<void>;
}
export const RUN_STAGES = ["chain_verify", "load", "engine", "write", "done"] as const;
export type RunStage = (typeof RUN_STAGES)[number];
async function staged<T>(opts: Pick<RunOptions, "timings" | "onStage">, stage: RunStage, fn: () => Promise<T>): Promise<T> {
  await opts.onStage?.(stage);
  const t0 = performance.now();
  try { return await fn(); } finally { if (opts.timings) opts.timings[stage] = (opts.timings[stage] ?? 0) + Math.round(performance.now() - t0); }
}

/**
 * (Live data: verify against the chain first, see chain-verify.ts.) Load the entity's rows → reconcile → persist the five parts, differences (append-only), exceptions, write-off
 * proposals and journal proposals (always pending sign-off) → audit, and record the run (rc7 phase 3a, runs.ts).
 * The same input under the same rule-set version and policy revision as the last run writes nothing ("no change").
 * Payments a person closed are left as they were; a run that would decide one differently records a notice instead.
 */
export async function runReconciliation(ctx: TenantContext, entityId: string, idempotencyKey: string, opts: RunOptions = {}) {
  require(ctx, "merchant_reconcile");
  requireEntity(ctx, entityId);
  const key = IdempotencyKey.parse(idempotencyKey);
  const trigger = opts.trigger ?? "manual";
  const version = opts.ruleSetVersion ?? RULE_SET_VERSION;
  const startedAt = new Date();
  let chainChecks: QueuedChainChecks | undefined;
  try {
    // rc7 phase 2: a live organisation's payments are verified against chain data first (sample data is seeded with
    // its recorded chain facts). Reads happen outside the reconcile transaction; failed reads are stored, not thrown.
    // Demo build: a demo organisation goes through the same verification, against the recorded chain file, at the
    // demo clock (src/lib/clearline/demo/clock.ts); verifyClientFromEnv refuses the recording for any other org.
    const mode = await orgDataMode(ctx);
    // v1/email-access: a sample company verifies against the sample pack's transfers only (never a real chain, never
    // a client a caller passes in); sampleChainClientFor reads the data mode from the database again and refuses any
    // other organisation, so a live organisation can never be given fictional chain data.
    if (mode === "sample_company") await staged(opts, "chain_verify", async () => verifyChainForEntity(ctx, entityId, await sampleChainClientFor(ctx, opts.now ?? new Date()), opts.now ? { now: opts.now } : {}));
    else if (isDataMode(mode) && usesUploadPipeline(mode)) {
      const how = opts.chainChecks ?? "auto";
      const queue = how === "queue" || (how === "auto" && mode === "live" && !opts.chain && process.env.CLEARLINE_CHAIN_LIVE === "1");
      if (how === "skip") { /* the chain-check worker's re-run: its jobs just stored the facts */ }
      else if (queue) chainChecks = await staged(opts, "chain_verify", () => tenantTx(ctx, (tx) => queueChainChecks(tx, ctx, entityId)));
      else await staged(opts, "chain_verify", () => verifyChainForEntity(ctx, entityId, opts.chain ?? verifyClientFromEnv(process.env, mode),
        { ...(mode === "demo" ? { now: opts.now ?? demoNow() } : opts.now ? { now: opts.now } : {}), ...(opts.chainBudget ? { budget: opts.chainBudget } : {}) }));
    }
    const r = await tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "merchant_reconcile", entityId }, () => reconcileInTx(tx, ctx, entityId, { trigger, version, startedAt, jobId: opts.jobId ?? null, exceptionsAt: mode === "sample_company" ? opts.now : undefined }, opts)));
    await opts.onStage?.("done");
    return chainChecks ? { ...r, body: { ...r.body, chainChecks } } : r;
  } catch (e) {
    // A failed run is recorded with a code (never the message). An unknown entity or a refused member is not a run.
    if (!(e instanceof AccessDenied)) {
      await tenantTx(ctx, async (tx) => {
        const { policyRevision } = await runState(tx, ctx.orgId, entityId);
        await tx.insert(t.reconciliationRuns).values({ orgId: ctx.orgId, entityId, trigger, jobId: opts.jobId ?? null, startedBy: ctx.userId, ruleSetVersion: version, policyRevision, status: "failed", startedAt: stampAt(startedAt), finishedAt: stampNow(), errorCode: errorCodeOf(e) });
      }).catch(() => undefined);
    }
    throw e;
  }
}

export type RunBody = {
  label: DataLabel; entityId: string; inputSha256: string; engineVersion: string; ruleSetVersion: string; policyRevision: number; runId: string; status: "changed" | "no_change"; changed: boolean;
  records?: number; newDifferences?: number; supersededDifferences?: number; exceptions?: number; resolvedExceptions?: number; newWriteoffs?: number; supersededWriteoffs?: number; journals?: number; kept?: number; notices?: number; runCounts?: RunCounts;
  /** feat/chain-live: the chain checks this run queued for the worker (live chain reads on). */
  chainChecks?: QueuedChainChecks;
};

/** Open "unidentified receipt" exceptions of this entity whose transfer a provider record now claims: the question is answered. */
async function claimedReceiptExceptions(tx: Tx, orgId: string, entityId: string, input: ReconcileInput, current: ReadonlySet<string>): Promise<{ id: string }[]> {
  const rows = (await tx.select({ id: t.reconExceptions.id }).from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, orgId), eq(t.reconExceptions.entityId, entityId),
    sql`${t.reconExceptions.id} like ${`${RECEIPT_EXCEPTION_PREFIX}%`} and ${t.reconExceptions.status} <> 'resolved'`))).filter((x) => !current.has(x.id));
  if (!rows.length) return [];
  const rules = await receiptRules(tx, orgId), byId = new Map(input.transfers.map((x) => [receiptExceptionId(x), x]));
  // only a claim closes it: a transfer the chain took back, or one that could not be read this time, stays for a person
  return rows.filter(({ id }) => { const x = byId.get(id); return x && rules.claimed({ ...x, fromAddress: x.from, toAddress: x.to }); });
}

async function reconcileInTx(tx: Tx, ctx: TenantContext, entityId: string, run: { trigger: RunTrigger; version: string; startedAt: Date; jobId: string | null; exceptionsAt?: Date }, opts: Pick<RunOptions, "timings" | "onStage"> = {}): Promise<{ status: number; body: RunBody }> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${ctx.orgId}|merchant_reconcile|${entityId}`}))`);
  const input = await staged(opts, "load", () => load(tx, ctx, entityId));
  const hash = inputSha256(input);
  const orderIds = input.invoices.map((i) => i.orderId);
  const { prev, policyRevision } = await runState(tx, ctx.orgId, entityId);
  const runRow = { orgId: ctx.orgId, entityId, trigger: run.trigger, jobId: run.jobId, startedBy: ctx.userId, ruleSetVersion: run.version, policyRevision, inputSha256: hash, startedAt: stampAt(run.startedAt),
    engineVersion: MERCHANT_ENGINE_VERSION, inputManifest: await inputManifest(tx, ctx.orgId, entityId, input) };
  const meta = { label: await orgLabel(tx, ctx.orgId), entityId, inputSha256: hash, engineVersion: MERCHANT_ENGINE_VERSION, ruleSetVersion: run.version, policyRevision };
  if (prev && prev.inputSha256 === hash && prev.ruleSetVersion === run.version && prev.policyRevision === policyRevision) {
    const [r] = await tx.insert(t.reconciliationRuns).values({ ...runRow, status: "no_change", finishedAt: stampNow(), matched: prev.matched, withDifference: prev.withDifference,
      review: prev.review, exceptions: prev.exceptions, unpaid: prev.unpaid, kept: prev.kept, notices: 0 }).returning({ id: t.reconciliationRuns.id });
    return { status: 200, body: { ...meta, runId: r.id, status: "no_change" as const, changed: false, records: orderIds.length, newDifferences: 0, supersededDifferences: 0, exceptions: prev.exceptions, resolvedExceptions: 0, newWriteoffs: 0, supersededWriteoffs: 0, journals: 0, kept: prev.kept, notices: 0 } };
  }
  // rc7 phase 3a: a payment a person closed keeps its stored decision; a different new decision becomes a notice
  const closed = await closedOrders(tx, ctx.orgId, orderIds);
  // v1 phase 3: a payment of a locked month is kept too, whatever its state (period-close.ts; the database refuses any
  // write to it anyway); a different new decision for it becomes a correction in the next open month
  const locked = await lockedPayments(tx, ctx.orgId, entityId);
  const keepIds = [...new Set([...closed, ...locked.orders.keys()])];
  const stored = new Map(keepIds.length ? (await tx.select().from(t.matchRecords).where(and(eq(t.matchRecords.orgId, ctx.orgId), anyOf(t.matchRecords.orderId, keepIds)))).map((m) => [m.orderId, m]) : []);
  const isKept = (orderId: string | null | undefined) => !!orderId && ((closed.has(orderId) && stored.has(orderId)) || locked.orders.has(orderId));
  // v1/ledger-grade part 3: the evidence this entity's payments and batches (and other entities) already hold
  const keptSet = new Set(orderIds.filter((o) => isKept(o)));
  const consumed = await heldForRun(tx, ctx.orgId, entityId, input, keptSet);
  const { result, journals } = await staged(opts, "engine", async () => { const result = reconcile(input, { consumed }); return { result, journals: proposeJournals(input, result) }; });
  await opts.onStage?.("write");
  const writeStarted = performance.now();
  const now = stampNow();
  // v4 M4 (B88): a sample company is built in seconds; its exceptions open and close on the sample calendar, so ages are believable
  const exceptionsAt = run.exceptionsAt ?? now;
  const keptCount = result.records.filter((r) => isKept(r.orderId)).length;
  const open = result.records.filter((r) => !isKept(r.orderId));
  const differ = result.records.filter((r) => isKept(r.orderId) && !locked.orders.has(r.orderId) && outcomeKey(newOutcome(r)) !== outcomeKey(storedOutcome(stored.get(r.orderId)!)));
  const toCorrect = result.records.filter((r) => locked.orders.has(r.orderId) && (!stored.has(r.orderId) || outcomeKey(newOutcome(r)) !== outcomeKey(storedOutcome(stored.get(r.orderId)!))));
  const runId = randomUUID();
  const openIds = orderIds.filter((o) => !isKept(o));
  // v1 phase 0: the open payments' stored difference rows; the current ones are what each payment's decision named
  // before this run re-decides it
  const storedDiffs = await storedDifferenceIds(tx, ctx.orgId, openIds);
  const diffIdOf = differenceIdsFor(new Map(open.flatMap((r) => r.explanation.differences.map((d) => [`${r.orderId}|${d.id}`, contentId(d.id, { orderId: r.orderId, type: d.type, amountMinor: d.amountMinor, currency: d.currency, ruleId: d.ruleId })] as const))), storedDiffs, runId);
  const writeOffs = result.writeOffs.filter((w) => !isKept(w.orderId));
  const woIdOf = new Map(writeOffs.map((w) => [w.id, contentId(w.id, { orderId: w.orderId, amountMinor: w.amountMinor, direction: w.direction, currency: w.currency, differenceIds: w.differenceIds.map((id) => diffIdOf.get(`${w.orderId}|${id}`)) })]));
  // rc7 phase 3b: written in chunks (the same rows and values as one statement per row)
  const records = open.map((r) => {
    const explanation = { ...r.explanation, differences: r.explanation.differences.map((d) => ({ ...d, persistedId: diffIdOf.get(`${r.orderId}|${d.id}`) })) };
    return {
      orgId: ctx.orgId, orderId: r.orderId, decision: r.explanation.decision, decidingStep: r.explanation.decidingStep, ruleId: r.explanation.ruleId,
      chain: plain(r.chain) as object, provider: plain(r.provider) as object, bank: plain(r.bank) as object, ledger: plain(r.ledger) as object,
      explanation: plain({ ...explanation, attention: r.attention ?? null, label: meta.label }) as object, engineVersion: MERCHANT_ENGINE_VERSION, inputSha256: hash, computedAt: now,
      bankEvidence: storableEvidence(r.bank.evidence), settled: r.bank.settled,
    };
  });
  // v1 phase 3 (volume): only records whose content changed are rewritten (bulk.ts statements); every other open
  // record gets this run's input hash and time in one narrow update. The stored state is exactly what rewriting every
  // record gives. The fingerprint is guarded by the database (0079, was 0064: any other change to a record's content clears it).
  const withSha = records.map((r) => ({ ...r, contentSha256: recordSha(r) }));
  const storedSha = new Map((await tx.select({ orderId: t.matchRecords.orderId, sha: t.matchRecords.contentSha256, decision: t.matchRecords.decision }).from(t.matchRecords)
    .where(and(eq(t.matchRecords.orgId, ctx.orgId), anyOf(t.matchRecords.orderId, records.map((r) => r.orderId))))).map((x) => [x.orderId, x]));
  const changedRecords = withSha.filter((r) => storedSha.get(r.orderId)?.sha !== r.contentSha256);
  const sameRecords = withSha.filter((r) => storedSha.get(r.orderId)?.sha === r.contentSha256).map((r) => r.orderId);
  await bulkInsert(tx, t.matchRecords, changedRecords, { onConflict: { target: ["org_id", "order_id"], set: setExcluded(["decision", "deciding_step", "rule_id", "chain", "provider", "bank", "ledger",
    "explanation", "engine_version", "input_sha256", "computed_at", "bank_evidence", "settled", "content_sha256"]) } });
  if (sameRecords.length) await tx.update(t.matchRecords).set({ inputSha256: hash, computedAt: now }).where(and(eq(t.matchRecords.orgId, ctx.orgId), anyOf(t.matchRecords.orderId, sameRecords)));
  // the run's own row is written last (with its counts): its foreign keys from differences are checked at commit
  await tx.execute(sql`set constraints differences_run_fk, differences_superseded_by_run_fk deferred`);
  const diffs = open.flatMap((r) => r.explanation.differences.map((d) => ({ orgId: ctx.orgId, id: diffIdOf.get(`${r.orderId}|${d.id}`)!, orderId: r.orderId, type: d.type, amountMinor: d.amountMinor, currency: d.currency, reason: d.reason, ruleId: d.ruleId,
    runId, ruleSetVersion: run.version, stampSource: "run" as const })));
  const newDiffs = await bulkInsert(tx, t.differences, diffs, { onConflict: { target: ["org_id", "id"], doNothing: true }, returning: ["id"] });
  // v1 phase 0: a re-decided payment's earlier rows that its new decision no longer names are marked superseded by this
  // run (kept, never deleted; amounts never change). Closed payments are not re-decided, so their rows are untouched.
  const currentDiffIds = new Set(diffIdOf.values());
  const supersede = [...storedDiffs].filter(([id, superseded]) => !superseded && !currentDiffIds.has(id)).map(([id]) => id);
  for (let i = 0; i < supersede.length; i += 1000) {
    await tx.update(t.differences).set({ supersededAt: now, supersededByRunId: runId })
      .where(and(eq(t.differences.orgId, ctx.orgId), inArray(t.differences.id, supersede.slice(i, i + 1000)), isNull(t.differences.supersededAt)));
  }
  // v4 P3: a payment two people matched in full is no longer unidentified, so the run does not raise it again
  const answered = result.exceptions.some((e) => e.id.startsWith(RECEIPT_EXCEPTION_PREFIX)) ? await explainedReceipts(tx, ctx.orgId) : new Set<string>();
  const exceptions = result.exceptions.filter((e) => !isKept(e.orderId) && !answered.has(e.id));
  // v4 M5: signed webhooks, queued in this transaction: payments this run matched, and exceptions seen for the first time
  const isMatch = (d: string | undefined) => d === "matched" || d === "matched_with_difference";
  await queueWebhooks(tx, async (wants) => {
    const known = wants("exception.created") && exceptions.length ? new Set((await tx.select({ id: t.reconExceptions.id }).from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, ctx.orgId), anyOf(t.reconExceptions.id, exceptions.map((e) => e.id))))).map((x) => x.id)) : new Set<string>();
    return [
      ...(wants("payment.matched") ? changedRecords.filter((r) => isMatch(r.decision) && !isMatch(storedSha.get(r.orderId)?.decision)) : []).map((r) => ({ type: "payment.matched" as const, record: r.orderId, entity: entityId, status: r.decision })),
      ...exceptions.filter((e) => !known.has(e.id)).map((e) => ({ type: "exception.created" as const, record: e.id, entity: entityId, status: "open" })),
    ];
  });
  const exIds = new Set(exceptions.map((e) => e.id));
  await bulkInsert(tx, t.reconExceptions, exceptions.map((e) => ({ orgId: ctx.orgId, id: e.id, orderId: e.orderId ?? null, entityId, ownerRole: e.owner, reason: e.reason, nextStep: e.nextStep, status: "open", openedAt: exceptionsAt, exceptionRuleId: e.ruleId })), {
    // B236: the rule it is raised under now is kept; closing it (below) leaves the column alone
    onConflict: { target: ["org_id", "id"], set: sql`entity_id = coalesce(recon_exceptions.entity_id, excluded.entity_id), owner_role = excluded.owner_role, reason = excluded.reason, next_step = excluded.next_step,
      exception_rule_id = coalesce(excluded.exception_rule_id, recon_exceptions.exception_rule_id),
      status = case when recon_exceptions.status = 'resolved' then 'open' else recon_exceptions.status end, closed_at = null` },
  });
  const stale = openIds.length ? (await tx.select({ id: t.reconExceptions.id }).from(t.reconExceptions)
    .where(and(eq(t.reconExceptions.orgId, ctx.orgId), anyOf(t.reconExceptions.orderId, openIds), sql`${t.reconExceptions.status} <> 'resolved'`)))
    // ledger-grade: a chain-reorg exception (chain-verify.ts) is not the engine's to close: a person resolves it
    .filter((x) => !exIds.has(x.id) && !x.id.startsWith(REORG_EXCEPTION_PREFIX)) : [];
  stale.push(...await claimedReceiptExceptions(tx, ctx.orgId, entityId, input, exIds));
  for (let i = 0; i < stale.length; i += 1000) await tx.update(t.reconExceptions).set({ status: "resolved", closedAt: exceptionsAt }).where(and(eq(t.reconExceptions.orgId, ctx.orgId), inArray(t.reconExceptions.id, stale.slice(i, i + 1000).map((x) => x.id))));
  const woRows = writeOffs.map((w) => ({
    orgId: ctx.orgId, id: woIdOf.get(w.id)!, orderId: w.orderId, amountMinor: w.amountMinor, currency: w.currency,
    differenceIds: w.differenceIds.map((id) => diffIdOf.get(`${w.orderId}|${id}`)!), status: "proposed",
  }));
  const newWo = await bulkInsert(tx, t.writeoffProposals, woRows, { onConflict: { target: ["org_id", "id"], doNothing: true }, returning: ["id"] });
  // a write-off the engine no longer proposes (the payment changed) is superseded, with any pending request for it
  const currentWo = new Set(woIdOf.values());
  const oldWo = openIds.length ? (await tx.select().from(t.writeoffProposals).where(and(eq(t.writeoffProposals.orgId, ctx.orgId), anyOf(t.writeoffProposals.orderId, openIds),
    inArray(t.writeoffProposals.status, ["proposed", "awaiting_approval"])))).filter((w) => !currentWo.has(w.id)) : [];
  for (const w of oldWo) {
    await tx.update(t.approvalRequests).set({ status: "superseded", closedAt: now }).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, "merchant_writeoff"), eq(t.approvalRequests.subjectId, w.id), eq(t.approvalRequests.status, "pending")));
    await tx.update(t.writeoffProposals).set({ status: "superseded" }).where(and(eq(t.writeoffProposals.orgId, ctx.orgId), eq(t.writeoffProposals.id, w.id)));
  }
  // a journal about closed payments only is left as it was (it may wait for an approved write-off)
  const keptJournal = (orderIdsOf: string[]) => orderIdsOf.length > 0 && orderIdsOf.every((o) => isKept(o));
  // v1 phase 3: and a journal dated in a locked month is left as it was
  const lockedEntry = (entryDate: string | null | undefined) => !!entryDate && locked.periods.has(entryDate.slice(0, 7));
  const writtenJournals = journals.filter((j) => !keptJournal(j.evidence.orderIds) && !lockedEntry(j.entryDate));
  const journalRows = writtenJournals.map((j) => {
    // Document A "(on approval)" lines name the approval they wait for; write-off ids map to their stored ids.
    const lines = j.lines.map((l) => (l.onApproval ? { ...l, onApproval: woIdOf.get(l.onApproval) ?? l.onApproval } : l));
    return { orgId: ctx.orgId, id: j.id, entityId, pattern: j.kind, lines: plain(lines) as object, currency: j.currency, status: "proposed", postingRuleStatus: "pending_sign_off",
      evidenceRefs: plain({ ...j.evidence, ruleId: j.ruleId, entryDate: j.entryDate, memo: j.memo, requiresApprovalOf: j.requiresApprovalOf ? woIdOf.get(j.requiresApprovalOf) ?? j.requiresApprovalOf : null, label: meta.label }) as object };
  });
  // v1 phase 3: a proposal already stored with the same content (or no longer proposed) is left as it is: the same
  // state as the upsert below writes for it
  const journalSha = journalRows.map((j) => ({ ...j, contentSha256: journalContentSha(j) }));
  const storedJ = new Map((await tx.select({ id: t.merchantJournalProposals.id, sha: t.merchantJournalProposals.contentSha256, status: t.merchantJournalProposals.status }).from(t.merchantJournalProposals)
    .where(and(eq(t.merchantJournalProposals.orgId, ctx.orgId), anyOf(t.merchantJournalProposals.id, journalRows.map((j) => j.id))))).map((x) => [x.id, x]));
  const journalWrites = journalSha.filter((j) => { const o = storedJ.get(j.id); return !o || (o.status === "proposed" && o.sha !== j.contentSha256); });
  await bulkInsert(tx, t.merchantJournalProposals, journalWrites, { onConflict: { target: ["org_id", "id"], set: setExcluded(["entity_id", "pattern", "lines", "currency", "evidence_refs", "content_sha256"]), where: sql`merchant_journal_proposals.status = 'proposed'` } });
  // v4 P3: payments to the company's own wallet that two people matched have their entry too
  const receiptEntries = await writeReceiptJournals(tx, ctx.orgId, entityId);
  const keep = [...journals.map((j) => j.id), ...receiptEntries.ids];
  const keptOrders = keepIds.filter((o) => isKept(o));
  await tx.update(t.merchantJournalProposals).set({ status: "superseded" }).where(and(eq(t.merchantJournalProposals.orgId, ctx.orgId), eq(t.merchantJournalProposals.entityId, entityId),
    eq(t.merchantJournalProposals.status, "proposed"), keep.length ? sql`not (${anyOf(t.merchantJournalProposals.id, keep)})` : sql`true`,
    locked.periods.size ? sql`coalesce(substr(${t.merchantJournalProposals.evidenceRefs} ->> 'entryDate', 1, 7), '') <> all(${sql.param([...locked.periods])}::text[])` : sql`true`,
    keptOrders.length ? sql`not (coalesce(${t.merchantJournalProposals.evidenceRefs} -> 'orderIds', '[]'::jsonb) <@ ${JSON.stringify(keptOrders)}::jsonb and jsonb_array_length(coalesce(${t.merchantJournalProposals.evidenceRefs} -> 'orderIds', '[]'::jsonb)) > 0)` : sql`true`));
  const notices = differ.length ? await tx.insert(t.ruleChangeNotices).values(differ.map((r) => {
    const m = stored.get(r.orderId)!;
    const fingerprint = sha256(`${outcomeKey(storedOutcome(m))}|${outcomeKey(newOutcome(r))}`);
    return { orgId: ctx.orgId, entityId, orderId: r.orderId, runId, ruleSetVersion: run.version, policyRevision, storedDecision: m.decision, storedRuleId: m.ruleId, newDecision: r.explanation.decision, newRuleId: r.explanation.ruleId, fingerprint };
  })).onConflictDoNothing().returning({ id: t.ruleChangeNotices.id }) : [];
  // v1 phase 3: corrections of locked months, each filed once per (payment, outcome) in the next open month
  if (toCorrect.length) await bulkInsert(tx, t.periodCorrections, toCorrect.map((r) => {
    const m = stored.get(r.orderId);
    const corrects = locked.orders.get(r.orderId)!;
    return { orgId: ctx.orgId, entityId, orderId: r.orderId, correctsPeriod: corrects, correctionPeriod: correctionPeriod(corrects, locked.periods), runId,
      storedDecision: m?.decision ?? null, storedRuleId: m?.ruleId ?? null, newDecision: r.explanation.decision, newRuleId: r.explanation.ruleId,
      fingerprint: sha256(`${m ? outcomeKey(storedOutcome(m)) : "none"}|${outcomeKey(newOutcome(r))}`) };
  }), { onConflict: { target: ["org_id", "order_id", "fingerprint"], doNothing: true } });
  const effective = result.records.map((r) => (isKept(r.orderId) && stored.has(r.orderId) ? { decision: stored.get(r.orderId)!.decision, creditedMinor: String((stored.get(r.orderId)!.ledger as { creditedMinor: string }).creditedMinor) } : { decision: r.explanation.decision, creditedMinor: r.ledger.creditedMinor.toString() }));
  // v1/ledger-grade part 3: what this run consumes and releases; every refused reuse is audited
  const evidence = await writeEvidencePlan(tx, ctx, entityId, runId, result, keptSet);
  const rc = runCounts(effective, exceptions.length, keptCount, notices.length);
  await tx.insert(t.reconciliationRuns).values({ ...runRow, id: runId, status: "changed", finishedAt: stampNow(), ...rc });
  const counts = { records: result.records.length, newDifferences: newDiffs.length, supersededDifferences: supersede.length, exceptions: exceptions.length, resolvedExceptions: stale.length, newWriteoffs: newWo.length, supersededWriteoffs: oldWo.length, journals: writtenJournals.length + receiptEntries.ids.length, kept: keptCount, notices: notices.length };
  if (opts.timings) opts.timings.write = (opts.timings.write ?? 0) + Math.round(performance.now() - writeStarted);
  await serverAudit(tx, ctx, "merchant_reconciliation_run", "merchant_entity", entityId,
    `Reconciled ${counts.records} payments (engine ${MERCHANT_ENGINE_VERSION}, rules ${run.version}, policy r${policyRevision}, input sha256 ${hash.slice(0, 12)}…): ${counts.exceptions} exceptions, ${counts.newWriteoffs} new write-off proposals, ${counts.journals} journal proposals pending sign-off, ${counts.kept} closed payments kept, ${counts.notices} rule-change notices`,
    { inputSha256: hash, engineVersion: MERCHANT_ENGINE_VERSION, ruleSetVersion: run.version, policyRevision, runId, ...counts, evidence });
  return { status: 200, body: { ...meta, runId, status: "changed" as const, changed: true, ...counts, runCounts: rc } };
}

// ---------------------------------------------------------------------------------------------
// Matching policy (Admin only; the database refuses anyone else and stale revisions)
// ---------------------------------------------------------------------------------------------

const Minor = z.union([z.string().regex(/^\d{1,15}$/), z.number().int().min(0)]).transform((v) => BigInt(v));
export const PolicyPatch = z.object({
  toleranceBps: z.number().int().min(0).max(1000).optional(),
  toleranceAbsMinor: Minor.optional(),
  toleranceCombine: z.enum(["smaller", "larger"]).optional(),
  writeoffThresholdMinor: Minor.optional(),
  allowImportedBankLinesAsVerified: z.boolean().optional(),
  // v4 M2 (B108): exception age targets in whole days; the database holds the same bounds (migration 0127)
  ageTargetUnderpaymentDays: z.number().int().min(AGE_TARGET_MIN).max(AGE_TARGET_MAX).optional(),
  ageTargetUnidentifiedDays: z.number().int().min(AGE_TARGET_MIN).max(AGE_TARGET_MAX).optional(),
  ageTargetOtherDays: z.number().int().min(AGE_TARGET_MIN).max(AGE_TARGET_MAX).optional(),
}).strict();

export async function updateMerchantPolicy(ctx: TenantContext, entityId: string, patch: z.input<typeof PolicyPatch>, expectedRevision: number, idempotencyKey: string) {
  require(ctx, "manage_policy");
  requireEntity(ctx, entityId);
  const p = PolicyPatch.parse(patch);
  const key = IdempotencyKey.parse(idempotencyKey);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "merchant_policy", entityId, patch: plain(p), expectedRevision }, async () => {
    const r = await tx.update(t.merchantPolicy).set({ ...p, revision: expectedRevision + 1, updatedAt: stampNow() })
      .where(and(eq(t.merchantPolicy.orgId, ctx.orgId), eq(t.merchantPolicy.entityId, entityId), eq(t.merchantPolicy.revision, expectedRevision))).returning({ revision: t.merchantPolicy.revision });
    if (!r.length) throw new RequestRefused(409, "STALE_POLICY", "The policy changed since you read it (or does not exist). Reload it and try again.");
    await serverAudit(tx, ctx, "merchant_policy_updated", "merchant_entity", entityId, `Matching policy revision ${r[0].revision}: ${Object.keys(p).join(", ")}`, plain(p));
    return { status: 200, body: { label: await orgLabel(tx, ctx.orgId), entityId, revision: r[0].revision } };
  }));
}

// ---------------------------------------------------------------------------------------------
// Write-offs: the engine proposes; a person submits it; a DIFFERENT Approver decides (rc5 two-person flow)
// ---------------------------------------------------------------------------------------------

/** v1 phase 1.3: refuse a payment of an entity outside the membership's scope as "not found". */
export async function requireOrderEntity(tx: Tx, ctx: TenantContext, orderId: string | null | undefined): Promise<string> {
  const [inv] = orderId ? await tx.select({ entityId: t.invoices.entityId }).from(t.invoices).where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.orderId, orderId))) : [];
  if (!inv) throw new AccessDenied(404, "Not found.");
  requireEntity(ctx, inv.entityId);
  return inv.entityId;
}

async function writeoffBinding(tx: Tx, ctx: TenantContext, writeoffId: string) {
  const [wo] = await tx.select().from(t.writeoffProposals).where(and(eq(t.writeoffProposals.orgId, ctx.orgId), eq(t.writeoffProposals.id, writeoffId))).for("update");
  if (!wo) throw new AccessDenied(404, "Not found.");
  await requireOrderEntity(tx, ctx, wo.orderId);
  const [mr] = await tx.select().from(t.matchRecords).where(and(eq(t.matchRecords.orgId, ctx.orgId), eq(t.matchRecords.orderId, wo.orderId)));
  const ids = wo.differenceIds as string[];
  const ds = ids.length ? await tx.select().from(t.differences).where(and(eq(t.differences.orgId, ctx.orgId), inArray(t.differences.id, ids))).orderBy(asc(t.differences.id)) : [];
  return {
    wo,
    binding: {
      label: await orgLabel(tx, ctx.orgId), writeoffId: wo.id, orderId: wo.orderId, amountMinor: wo.amountMinor.toString(), currency: wo.currency, differenceIds: ids,
      differences: ds.map((d) => ({ id: d.id, type: d.type, amountMinor: d.amountMinor.toString(), reason: d.reason })),
      matchDecision: mr?.decision ?? null, matchInputSha256: mr?.inputSha256 ?? null, engineVersion: mr?.engineVersion ?? null,
    },
  };
}

export async function proposeWriteoff(ctx: TenantContext, writeoffId: string, idempotencyKey: string) {
  require(ctx, "propose_writeoff");
  const key = IdempotencyKey.parse(idempotencyKey);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "merchant_writeoff_propose", writeoffId }, async () => {
    const { wo, binding } = await writeoffBinding(tx, ctx, writeoffId);
    if (wo.status !== "proposed" && wo.status !== "awaiting_approval") throw new RequestRefused(409, "WRITEOFF_CLOSED", `This write-off is ${wo.status}.`);
    if (binding.matchDecision !== "matched_with_difference") throw new RequestRefused(422, "WRITEOFF_NOT_SUPPORTED", "The payment is no longer matched with a difference; reconcile again.");
    const prior = await tx.select().from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, "merchant_writeoff"), eq(t.approvalRequests.subjectId, writeoffId))).for("update");
    for (const r of prior.filter((x) => x.status === "pending")) await tx.update(t.approvalRequests).set({ status: "superseded", closedAt: stampNow() }).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.id, r.id)));
    const version = prior.reduce((m, r) => Math.max(m, r.version), 0) + 1;
    const payload = { ...binding, version };
    const payloadSha256 = sha256(canonical(payload));
    const [req] = await tx.insert(t.approvalRequests).values({ orgId: ctx.orgId, subjectKind: "merchant_writeoff", subjectId: writeoffId, version, payload, payloadSha256, requestedBy: ctx.userId }).returning();
    await tx.update(t.writeoffProposals).set({ status: "awaiting_approval", approvalRequestId: req.id, preparedBy: ctx.userId }).where(and(eq(t.writeoffProposals.orgId, ctx.orgId), eq(t.writeoffProposals.id, writeoffId)));
    await serverAudit(tx, ctx, "merchant_writeoff_requested", "writeoff", writeoffId, `Write-off ${writeoffId} v${version} (${fmtFiat(wo.amountMinor, wo.currency as FiatCurrency)}) submitted for a second person's approval (sha256 ${payloadSha256.slice(0, 12)}…)`, { requestId: req.id });
    return { status: 201, body: { label: await orgLabel(tx, ctx.orgId), requestId: req.id, writeoffId, version, payloadSha256, payload } };
  }));
}

export async function decideWriteoff(ctx: TenantContext, requestId: string, input: z.infer<typeof Decision>, idempotencyKey: string) {
  require(ctx, "decide_approval");
  const d = Decision.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  if (!z.uuid().safeParse(requestId).success) throw new AccessDenied(404, "Not found.");
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "merchant_writeoff_decide", requestId, ...d }, async () => {
    const [req] = await tx.select().from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.id, requestId))).for("update");
    if (!req || req.subjectKind !== "merchant_writeoff") throw new AccessDenied(404, "Not found.");
    const [subject] = await tx.select({ orderId: t.writeoffProposals.orderId }).from(t.writeoffProposals).where(and(eq(t.writeoffProposals.orgId, ctx.orgId), eq(t.writeoffProposals.id, req.subjectId)));
    await requireOrderEntity(tx, ctx, subject?.orderId);
    if (req.requestedBy === ctx.userId) throw new RequestRefused(409, "MAKER_CANNOT_APPROVE", "You submitted this write-off; another approver must decide it.");
    if (req.status !== "pending") throw new RequestRefused(409, "REQUEST_CLOSED", `This request is ${req.status}.`);
    if (req.payloadSha256 !== d.payloadSha256) throw new RequestRefused(409, "VERSION_MISMATCH", "The write-off changed since you reviewed it. Review the current version.");
    const { wo, binding } = await writeoffBinding(tx, ctx, req.subjectId);
    if (d.decision === "approve") {
      const pl = req.payload as typeof binding & { version: number };
      if (wo.approvalRequestId !== req.id || canonical({ ...binding, version: pl.version }) !== canonical(pl)) {
        throw new RequestRefused(409, "STALE_WRITEOFF", "The payment was reconciled again or the write-off changed after this request was made. Ask for a new version.");
      }
    }
    const [dec] = await tx.insert(t.approvalDecisions).values({ orgId: ctx.orgId, requestId, decidedBy: ctx.userId, decision: d.decision, reason: d.reason, payloadSha256: d.payloadSha256 }).returning();
    await recordApprovalStatement(tx, ctx, req, dec);
    const status = d.decision === "approve" ? "approved" : "rejected";
    await tx.update(t.approvalRequests).set({ status, closedAt: stampNow() }).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.id, requestId)));
    await tx.update(t.writeoffProposals).set({ status }).where(and(eq(t.writeoffProposals.orgId, ctx.orgId), eq(t.writeoffProposals.id, wo.id)));
    await serverAudit(tx, ctx, d.decision === "approve" ? "merchant_writeoff_approved" : "merchant_writeoff_rejected", "writeoff", wo.id, `${status === "approved" ? "Approved" : "Rejected"} write-off ${wo.id} v${req.version} by a second person: ${d.reason}`, { requestId, payloadSha256: d.payloadSha256 });
    return { status: 200, body: { label: await orgLabel(tx, ctx.orgId), requestId, writeoffId: wo.id, status } };
  }));
}

// ---------------------------------------------------------------------------------------------
// Imported bank lines (rc5 CSV import → bank_lines). Imported, not bank-authenticated.
// ---------------------------------------------------------------------------------------------

/**
 * Bridge a CONFIRMED rc5 statement import (second person, decideStatementImport) into merchant bank lines with
 * source 'csv_import' and the import id. Such a line is labelled "imported, not bank-authenticated" and never alone
 * makes settlement verified unless the entity's policy allows it (default off).
 */
export async function bankLinesFromImport(ctx: TenantContext, importId: string, entityId: string, idempotencyKey: string) {
  require(ctx, "import_statement");
  requireEntity(ctx, entityId);
  const key = IdempotencyKey.parse(idempotencyKey);
  if (!z.uuid().safeParse(importId).success) throw new AccessDenied(404, "Not found.");
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "merchant_bank_lines_from_import", importId, entityId }, async () => {
    const [imp] = await tx.select().from(t.statementImports).where(and(eq(t.statementImports.orgId, ctx.orgId), eq(t.statementImports.id, importId)));
    if (!imp) throw new AccessDenied(404, "Not found.");
    if (imp.status !== "imported") throw new RequestRefused(409, "IMPORT_NOT_CONFIRMED", "Only an import a second person confirmed can become bank lines.");
    const [ent] = await tx.select().from(t.merchantEntities).where(and(eq(t.merchantEntities.orgId, ctx.orgId), eq(t.merchantEntities.id, entityId)));
    if (!ent) throw new AccessDenied(404, "Not found.");
    const staged = (imp.lines as { row: number; line: StatementLineInput }[]).filter((s) => s.line.direction === "credit" && s.line.currency === ent.functionalCurrency);
    const rows = staged.map((s) => ({
      orgId: ctx.orgId, lineId: `IMP-${s.line.lineId}`, account: s.line.accountRef, currency: s.line.currency, valueDate: s.line.valueDate, amountMinor: BigInt(s.line.amountMinor),
      description: s.line.reference, source: "csv_import", importId, entityId, provenance: `${IMPORTED_BANK_LINE_LABEL}: ${imp.fileName} row ${s.row} (sha256 ${imp.fileSha256.slice(0, 12)}…)`,
    }));
    const written = rows.length ? await tx.insert(t.bankLines).values(rows).onConflictDoNothing().returning({ id: t.bankLines.lineId }) : [];
    await serverAudit(tx, ctx, "merchant_bank_lines_imported", "statement_import", importId, `${written.length} imported bank line(s) for ${entityId} (${IMPORTED_BANK_LINE_LABEL})`, { entityId, lineIds: written.map((w) => w.id) });
    return { status: 200, body: { label: await orgLabel(tx, ctx.orgId), importId, entityId, bankLineIds: written.map((w) => w.id), skipped: (imp.lines as unknown[]).length - staged.length, bankLineLabel: IMPORTED_BANK_LINE_LABEL } };
  }));
}

// ---------------------------------------------------------------------------------------------
// Read models
// ---------------------------------------------------------------------------------------------

interface StoredTransfer { network: string; txHash: string; timestamp: string; to: string; symbol: string; tokenContract: string; amountBaseUnits?: string | number; decimals?: number; from?: string }
interface StoredRecord { orderId: string; decision: MatchDecision; ruleId: string; chain: { transfers: StoredTransfer[]; pending?: { txHash: string }[] }; provider: { records: { batchId?: string }[] }; ledger: { invoice: { amountMinor: string; currency: string; entityId: string }; creditedMinor: string; openBalanceMinor: string; customerOverpaymentMinor?: string; balanceState?: string; balanceLabel: string; fiatValue?: { status: string; amountMinor?: string } }; explanation: { differences: { type: string }[] } }

async function storedRecords(tx: Tx, orgId: string, entityId?: string) {
  const rows = await tx.select({ m: t.matchRecords, inv: t.invoices }).from(t.matchRecords)
    .innerJoin(t.invoices, and(eq(t.invoices.orgId, t.matchRecords.orgId), eq(t.invoices.orderId, t.matchRecords.orderId)))
    .where(and(eq(t.matchRecords.orgId, orgId), ...(entityId ? [eq(t.invoices.entityId, entityId)] : []))).orderBy(asc(t.matchRecords.orderId));
  return rows.map(({ m, inv }) => ({ row: m, inv, rec: { orderId: m.orderId, decision: m.decision as MatchDecision, ruleId: m.ruleId, chain: m.chain, provider: m.provider, ledger: m.ledger, explanation: m.explanation } as StoredRecord }));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function dailyReport(ctx: TenantContext, entityId: string, date: string) {
  require(ctx, "read");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RequestRefused(422, "BAD_DATE", "Use YYYY-MM-DD.");
  return tenantRead(ctx, async (tx) => {
    const input = await load(tx, ctx, entityId);
    const off = input.entity.timeZone.utcOffsetMinutes;
    const recs = (await storedRecords(tx, ctx.orgId, entityId)).filter((r) => r.rec.chain.transfers.some((x) => localDate(x.timestamp, off) === date));
    const orders = new Set(recs.map((r) => r.row.orderId));
    const bridges = reconcile(input).bridges.filter((b) => b.providerDay === date);
    const ex = (await tx.select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, ctx.orgId), sql`${t.reconExceptions.status} <> 'resolved'`))).filter((e) => e.orderId && orders.has(e.orderId));
    const wos = (await tx.select().from(t.writeoffProposals).where(and(eq(t.writeoffProposals.orgId, ctx.orgId), inArray(t.writeoffProposals.status, ["proposed", "awaiting_approval"])))).filter((w) => orders.has(w.orderId));
    const tied = bridges.filter((b) => b.tied).length;
    return {
      label: await orgLabel(tx, ctx.orgId), entityId, date, timeZone: input.entity.timeZone.name, cutOffNote: PROVIDER_DAY_NOTE,
      payments: recs.length, settlementsTied: tied, settlementsSettled: bridges.filter((b) => b.settled).length, settlements: bridges.length, exceptions: ex.length, writeoffsAwaitingApproval: wos.length,
      summary: `${plural(recs.length, "payment")} · ${plural(tied, "settlement")} tied · ${plural(ex.length, "exception")} · ${plural(wos.length, "write-off")} awaiting approval`,
    };
  });
}

/**
 * The daily report for every date of one entity in one read (the same figures as dailyReport for each date): the
 * entity's input and stored records are loaded once and the bridges computed once, instead of once per date.
 */
export async function dailyReports(ctx: TenantContext, entityId: string, dates: string[]) {
  require(ctx, "read");
  for (const d of dates) if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new RequestRefused(422, "BAD_DATE", "Use YYYY-MM-DD.");
  return tenantRead(ctx, async (tx) => {
    const input = await load(tx, ctx, entityId);
    const off = input.entity.timeZone.utcOffsetMinutes;
    const all = await storedRecords(tx, ctx.orgId, entityId);
    const allBridges = reconcile(input).bridges;
    const ex = await tx.select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, ctx.orgId), sql`${t.reconExceptions.status} <> 'resolved'`));
    const wos = await tx.select().from(t.writeoffProposals).where(and(eq(t.writeoffProposals.orgId, ctx.orgId), inArray(t.writeoffProposals.status, ["proposed", "awaiting_approval"])));
    const label = await orgLabel(tx, ctx.orgId);
    const out = new Map<string, { label: string; entityId: string; date: string; timeZone: string; cutOffNote: string; payments: number; settlementsTied: number; settlementsSettled: number; settlements: number; exceptions: number; writeoffsAwaitingApproval: number; summary: string }>();
    for (const date of dates) {
      const recs = all.filter((r) => r.rec.chain.transfers.some((x) => localDate(x.timestamp, off) === date));
      const orders = new Set(recs.map((r) => r.row.orderId));
      const bridges = allBridges.filter((b) => b.providerDay === date);
      const nEx = ex.filter((e) => e.orderId && orders.has(e.orderId)).length;
      const nWo = wos.filter((w) => orders.has(w.orderId)).length;
      const tied = bridges.filter((b) => b.tied).length;
      out.set(date, {
        label, entityId, date, timeZone: input.entity.timeZone.name, cutOffNote: PROVIDER_DAY_NOTE,
        payments: recs.length, settlementsTied: tied, settlementsSettled: bridges.filter((b) => b.settled).length, settlements: bridges.length, exceptions: nEx, writeoffsAwaitingApproval: nWo,
        summary: `${plural(recs.length, "payment")} · ${plural(tied, "settlement")} tied · ${plural(nEx, "exception")} · ${plural(nWo, "write-off")} awaiting approval`,
      });
    }
    return out;
  });
}

export const PaymentFilters = z.object({
  entityId: z.string().max(64).optional(), result: z.enum(["matched", "matched_with_difference", "suggested_for_review", "exception"]).optional(),
  differenceType: z.string().max(40).optional(), network: z.string().max(20).optional(), token: z.string().max(120).optional(), batchId: z.string().max(64).optional(),
  minAgeDays: z.number().int().min(0).optional(), maxAgeDays: z.number().int().min(0).optional(), asOf: z.string().optional(), search: z.string().trim().max(200).optional(),
  /** v4: only payments with at least one transfer the engine set aside as not final yet (chain.pending). */
  pending: z.boolean().optional(),
  /** v4 M3b: only payments received at this wallet address (a transfer's To). */
  wallet: z.string().trim().min(1).max(120).optional(),
  /** v4 M3b: only payments with a transfer on a day in this range (entity local day, both ends included). */
  dateFrom: z.string().regex(ISO_DAY).optional(), dateTo: z.string().regex(ISO_DAY).optional(),
}).strict();

type PaymentFilter = z.output<typeof PaymentFilters>;
type StoredRow = Awaited<ReturnType<typeof storedRecords>>[number];

/** One payments-list row from its stored record and invoice (the same shape for the full list and for one page). */
function paymentRow(label: string, { rec, inv }: Pick<StoredRow, "rec" | "inv">, deposit: string[], asOf: number, rates: readonly (FxRate & { entityId: string | null })[] = [], labelOf: WalletLabelOf = () => null, offsetOf: (entityId: string) => number | null = () => null) {
  const tr = rec.chain.transfers;
  // v1 (#173): a token-priced invoice's fiat value only from a recorded rate; without one its amounts are null and
  // fiatValueStatus says "needs_rate" (never 0)
  const unk = unknownFiat(rec.ledger);
  return {
    label, orderId: rec.orderId, entityId: inv.entityId, decision: rec.decision, ruleId: rec.ruleId, invoiceMinor: inv.amountMinor === null ? null : inv.amountMinor.toString(), currency: inv.currency,
    // v1: a token-priced invoice has no fiat price; its token price (base units) is given instead
    ...(inv.priceTokenAmount !== null ? { priceToken: { network: inv.priceNetwork, contract: inv.priceTokenContract, baseUnits: String(inv.priceTokenAmount) },
      fiatValueStatus: rec.ledger.fiatValue?.status ?? NEEDS_RATE_STATUS, fiatValueMinor: rec.ledger.fiatValue?.status === "rated" ? String(rec.ledger.fiatValue.amountMinor) : null } : {}),
    creditedMinor: rec.ledger.creditedMinor, openBalanceMinor: minorOrNull(unk.open, rec.ledger.openBalanceMinor), balanceLabel: rec.ledger.balanceLabel,
    differenceTypes: [...new Set(rec.explanation.differences.map((d) => d.type))], networks: [...new Set(tr.map((x) => x.network))],
    tokens: [...new Set(tr.flatMap((x) => [x.symbol, x.tokenContract]))], batchIds: [...new Set(rec.provider.records.map((r) => r.batchId).filter((x): x is string => !!x))],
    txHashes: tr.map((x) => x.txHash), transfers: tr.map((x) => ({ network: x.network, txHash: x.txHash, symbol: x.symbol, from: x.from ?? null, to: x.to, toLabel: labelOf(inv.entityId, x.network, x.to) })), pendingTransfers: rec.chain.pending?.length ?? 0, depositAddresses: deposit, ageDays: Math.floor((asOf - inv.issuedAt.getTime()) / 86_400_000),
    received: receivedView(tr, rates.filter((r) => r.entityId === inv.entityId)),
    // v4 M3b Time column: the earliest transfer's block time (UTC ISO) and the entity's UTC offset to show it in
    receivedAt: earliestTime(tr.map((x) => x.timestamp)), utcOffsetMinutes: offsetOf(inv.entityId),
  };
}

/**
 * v4 M3b: the payment's received amount per token, and its USD value from a recorded rate only (received-amount.ts),
 * as strings for the client table. Transfers stored without an amount (older records) are left out of the sum.
 */
function receivedView(tr: readonly StoredTransfer[], rates: readonly FxRate[]) {
  const withAmount = tr.filter((x) => x.amountBaseUnits !== undefined && typeof x.decimals === "number");
  return receivedBySymbol(withAmount.map((x) => ({ symbol: x.symbol, amountBaseUnits: x.amountBaseUnits!, decimals: x.decimals!, timestamp: x.timestamp }))).map((l) => {
    const usd = usdValueOf(l, rates);
    return { symbol: l.symbol, text: l.text, baseUnits: l.baseUnits.toString(), decimals: l.decimals,
      usd: usd.status === "rated" ? { usdMinor: usd.usdMinor.toString(), note: `USD at ${usd.rate} per ${l.symbol}, ${usd.source}, rate recorded ${usd.rateAt}` } : { usdMinor: null, note: usd.reason } };
  });
}

type WalletLabelOf = (entityId: string, network: string, address: string) => string | null;

/** v4 M3b: the organisation's active receiving wallets and their names (entity_wallets), for the To column. */
async function walletLabels(tx: Tx, orgId: string): Promise<WalletLabelOf> {
  const rows = await tx.select({ entityId: t.entityWallets.entityId, network: t.entityWallets.network, address: t.entityWallets.address, label: t.entityWallets.label }).from(t.entityWallets)
    .where(and(eq(t.entityWallets.orgId, orgId), eq(t.entityWallets.status, "active")));
  return walletLabeller(rows);
}

/** v4 M3b date pill: each entity's fixed UTC offset (its local day), by entity id. */
async function entityOffsets(tx: Tx, orgId: string): Promise<Map<string, number>> {
  const rows = await tx.select({ id: t.merchantEntities.id, off: t.merchantEntities.utcOffsetMinutes }).from(t.merchantEntities).where(eq(t.merchantEntities.orgId, orgId));
  return new Map(rows.map((r) => [r.id, r.off]));
}

/** The recorded token/USD rates of an organisation (fx_rates), for the payments list's USD column. */
async function usdRates(tx: Tx, orgId: string): Promise<(FxRate & { entityId: string | null })[]> {
  const rows = await tx.select().from(t.fxRates).where(and(eq(t.fxRates.orgId, orgId), sql`${t.fxRates.pair} like '%/USD'`));
  return rows.map((r) => ({ entityId: r.entityId, pair: r.pair, rate: normRate(String(r.rate)), source: r.source, timestamp: r.observedAt.toISOString() }));
}
export type MerchantPaymentRow = ReturnType<typeof paymentRow>;

/** The fields the payment filters read (a payments-list row has every one of them). */
type Filterable = Pick<MerchantPaymentRow, "orderId" | "decision" | "differenceTypes" | "networks" | "tokens" | "batchIds" | "ageDays" | "txHashes" | "depositAddresses"> & {
  pendingTransfers?: number;
  /** v4 M3b wallet + date pills: each transfer's receiving address and time, and the entity's UTC offset (its local day). */
  receivers?: readonly string[]; transferTimes?: readonly string[]; utcOffsetMinutes?: number;
  /** B350: the customer the From column names (B224: engine-matched rows only), read only when a search is given. */
  payer?: string | null;
};
function paymentFilter(f: PaymentFilter) {
  const q = f.search?.toLowerCase();
  return (r: Filterable) => (!f.result || r.decision === f.result) && (!f.pending || (r.pendingTransfers ?? 0) > 0) && (!f.differenceType || r.differenceTypes.includes(f.differenceType))
    && (!f.network || r.networks.includes(f.network)) && (!f.token || r.tokens.some((x) => x.toLowerCase() === f.token!.toLowerCase())) && (!f.batchId || r.batchIds.includes(f.batchId))
    && (f.minAgeDays === undefined || r.ageDays >= f.minAgeDays) && (f.maxAgeDays === undefined || r.ageDays <= f.maxAgeDays)
    && (!q || [r.orderId, ...r.txHashes, ...r.depositAddresses, ...(r.payer ? [r.payer] : [])].some((x) => x.toLowerCase().includes(q)))
    && walletMatches(f.wallet, r.receivers ?? []) && inDayRange(r.transferTimes ?? [], r.utcOffsetMinutes ?? 0, f.dateFrom, f.dateTo);
}

/**
 * B350 (mockup 02-transactions search "Hash, address, counterparty, invoice"): with a search, the customer each
 * engine-matched payment's From column names (B224, `customersIn`: same entity, entity scope kept, never guessed), so
 * the search finds a payment by its customer. Without a search nothing is read.
 */
async function searchPayers(tx: Tx, ctx: TenantContext, search: string | undefined, rows: readonly { orderId: string; decision: string }[]) {
  if (!search) return () => null;
  const names = await customersIn(tx, ctx, rows.filter((r) => mayNamePayer(r.decision)).map((r) => r.orderId));
  return (orderId: string, decision: string) => fromNamesPayer(names.get(orderId), decision);
}

/** Deposit addresses by order, from their sealed copies (v1 Phase 5.3), quotes first then links, in stored order. */
async function depositsByOrder(tx: Tx, orgId: string, orderIds?: string[]): Promise<Map<string, string[]>> {
  if (orderIds && orderIds.length === 0) return new Map();
  const qw = orderIds ? and(eq(t.merchantQuotes.orgId, orgId), inArray(t.merchantQuotes.orderId, orderIds)) : eq(t.merchantQuotes.orgId, orgId);
  const lw = orderIds ? and(eq(t.paymentLinks.orgId, orgId), inArray(t.paymentLinks.orderId, orderIds)) : eq(t.paymentLinks.orgId, orgId);
  const quotes = await openRows(tx, orgId, "merchant_quotes", await tx.select().from(t.merchantQuotes).where(qw));
  const links = await openRows(tx, orgId, "payment_links", await tx.select().from(t.paymentLinks).where(lw));
  const out = new Map<string, string[]>();
  const add = (o: string | null, a: string) => { if (o === null) return; const xs = out.get(o); if (xs) xs.push(a); else out.set(o, [a]); };
  for (const q of quotes) add(q.orderId, q.depositAddress);
  for (const l of links) add(l.orderId, l.depositAddress);
  return out;
}

export async function listMerchantPayments(ctx: TenantContext, filters: z.input<typeof PaymentFilters> = {}) {
  require(ctx, "read");
  const f = PaymentFilters.parse(filters);
  if (f.entityId !== undefined) requireEntity(ctx, f.entityId);
  const asOf = f.asOf ? Date.parse(f.asOf) : Date.now();
  return tenantRead(ctx, async (tx) => {
    const deposits = await depositsByOrder(tx, ctx.orgId);
    const label = await orgLabel(tx, ctx.orgId);
    const rates = await usdRates(tx, ctx.orgId);
    const labelOf = await walletLabels(tx, ctx.orgId);
    const offsets = await entityOffsets(tx, ctx.orgId);
    const keep = paymentFilter(f);
    const stored = (await storedRecords(tx, ctx.orgId, f.entityId)).filter(({ inv }) => inEntityScope(ctx, inv.entityId));
    const payers = await searchPayers(tx, ctx, f.search, stored.map((r) => ({ orderId: r.rec.orderId, decision: r.rec.decision })));
    return stored
      .map((r) => ({ tr: r.rec.chain.transfers, row: paymentRow(label, r, deposits.get(r.rec.orderId) ?? [], asOf, rates, labelOf, (e) => offsets.get(e) ?? null) }))
      .filter(({ tr, row }) => keep({ ...row, receivers: tr.map((x) => x.to), transferTimes: tr.map((x) => x.timestamp), utcOffsetMinutes: offsets.get(row.entityId) ?? 0, payer: payers(row.orderId, row.decision) }))
      .map(({ row }) => row);
  });
}

/**
 * One page of the payments list, computed for that page only: the same rows, values and counts as
 * listMerchantPayments, newest first by the Time column (B288; the API and CSV keep invoice order), (then the `orders` restriction, then the page slice), but the full stored records, deposit
 * addresses and record summaries are read only for the rows shown. The filters run on a light projection of every
 * record (decision, difference types, networks, tokens, batches, hashes, age); deposit addresses are read for every
 * order only when a search needs them.
 */
export async function merchantPaymentsPage(ctx: TenantContext, filters: z.input<typeof PaymentFilters>, opts: {
  orders?: string[]; page: number; pageSize: number;
  /** The age reference, when it is still being read (the page shell's dataAsOf): awaited only when ages are needed, so the scan can start at once. Overrides filters.asOf. */
  asOfLater?: Promise<string | null | undefined>;
}) {
  require(ctx, "read");
  const f = PaymentFilters.parse(filters);
  if (f.entityId !== undefined) requireEntity(ctx, f.entityId);
  const asOfNow = f.asOf ? Date.parse(f.asOf) : Date.now();
  const asOfOf = async () => { if (!opts.asOfLater) return asOfNow; const a = await opts.asOfLater; return a ? Date.parse(a) : Date.now(); };
  const ageFilter = f.minAgeDays !== undefined || f.maxAgeDays !== undefined;
  return tenantRead(ctx, async (tx) => {
    let asOf = ageFilter ? await asOfOf() : asOfNow;
    const proj = {
      orderId: t.matchRecords.orderId, decision: t.matchRecords.decision,
      diffs: sql<string[] | null>`jsonb_path_query_array(${t.matchRecords.explanation}, '$.differences[*].type')`,
      networks: sql<string[] | null>`jsonb_path_query_array(${t.matchRecords.chain}, '$.transfers[*].network')`,
      symbols: sql<string[] | null>`jsonb_path_query_array(${t.matchRecords.chain}, '$.transfers[*].symbol')`,
      contracts: sql<string[] | null>`jsonb_path_query_array(${t.matchRecords.chain}, '$.transfers[*].tokenContract')`,
      hashes: sql<string[] | null>`jsonb_path_query_array(${t.matchRecords.chain}, '$.transfers[*].txHash')`,
      batches: sql<(string | null)[] | null>`jsonb_path_query_array(${t.matchRecords.provider}, '$.records[*].batchId')`,
      pendingTransfers: sql<number | null>`jsonb_array_length(coalesce(${t.matchRecords.chain}->'pending', '[]'::jsonb))`,
      receivers: sql<string[] | null>`jsonb_path_query_array(${t.matchRecords.chain}, '$.transfers[*].to')`,
      times: sql<string[] | null>`jsonb_path_query_array(${t.matchRecords.chain}, '$.transfers[*].timestamp')`,
    };
    // The invoice side (entity and issue date) is read for every record only when something needs it: an entity
    // filter, an age filter, an entity-scoped or auditor membership. Otherwise every stored record has its invoice
    // (the match_records_invoice_fk foreign key) under the same organisation policy, so the rows are the same, and the
    // invoices of the rows shown are read with their full records below.
    const dated = !!(f.dateFrom || f.dateTo);
    const needInvoice = dated || f.entityId !== undefined || f.minAgeDays !== undefined || f.maxAgeDays !== undefined || ctx.entityScope !== null || !!ctx.audit || ctx.role === "auditor";
    const light: { orderId: string; decision: string; issuedAt: Date | null; diffs: string[] | null; networks: string[] | null; symbols: string[] | null; contracts: string[] | null; hashes: string[] | null; batches: (string | null)[] | null; pendingTransfers: number | null; receivers: string[] | null; times: string[] | null; entityId?: string }[] = needInvoice
      ? (await tx.select({ ...proj, entityId: t.invoices.entityId, issuedAt: t.invoices.issuedAt }).from(t.matchRecords)
        .innerJoin(t.invoices, and(eq(t.invoices.orgId, t.matchRecords.orgId), eq(t.invoices.orderId, t.matchRecords.orderId)))
        .where(and(eq(t.matchRecords.orgId, ctx.orgId), ...(f.entityId ? [eq(t.invoices.entityId, f.entityId)] : []))).orderBy(asc(t.matchRecords.orderId)))
        .filter((r) => inEntityScope(ctx, r.entityId))
      : (await tx.select(proj).from(t.matchRecords).where(eq(t.matchRecords.orgId, ctx.orgId)).orderBy(asc(t.matchRecords.orderId))).map((r) => ({ ...r, issuedAt: null }));
    const deposits = f.search ? await depositsByOrder(tx, ctx.orgId) : null;
    const offsets = dated ? await entityOffsets(tx, ctx.orgId) : new Map<string, number>();
    const payers = await searchPayers(tx, ctx, f.search, light);
    const keep = paymentFilter(f);
    const asFilterable = (r: (typeof light)[number]): Filterable => ({
      orderId: r.orderId, decision: r.decision as MatchDecision, differenceTypes: r.diffs ?? [], networks: r.networks ?? [], tokens: [...(r.symbols ?? []), ...(r.contracts ?? [])],
      batchIds: (r.batches ?? []).filter((x): x is string => !!x), ageDays: r.issuedAt ? Math.floor((asOf - r.issuedAt.getTime()) / 86_400_000) : 0, txHashes: r.hashes ?? [], depositAddresses: deposits?.get(r.orderId) ?? [],
      pendingTransfers: Number(r.pendingTransfers ?? 0),
      receivers: r.receivers ?? [], transferTimes: r.times ?? [], utcOffsetMinutes: (r.entityId && offsets.get(r.entityId)) || 0,
      payer: payers(r.orderId, r.decision),
    });
    // B288: newest first by the Time column (the earliest transfer's block time), as mockup 02
    const filtered = newestFirst(light.filter((r) => keep(asFilterable(r))), (r) => earliestTime(r.times ?? []), (r) => r.orderId).map((r) => r.orderId);
    // v4 M3b: the status tabs' counts, over every filter except the status itself (result / pending)
    const keepOthers = paymentFilter({ ...f, result: undefined, pending: undefined });
    const tabCounts = countPaymentTabs(light.map(asFilterable).filter(keepOthers).map((r) => ({ decision: r.decision, pendingTransfers: r.pendingTransfers ?? 0 })));
    const orders = opts.orders ?? [];
    const shown = orders.length ? filtered.filter((o) => orders.includes(o)) : filtered;
    const pages = Math.max(1, Math.ceil(shown.length / opts.pageSize));
    const pageNo = Math.min(pages, Math.max(1, opts.page));
    const ids = shown.slice((pageNo - 1) * opts.pageSize, pageNo * opts.pageSize);
    const label = await orgLabel(tx, ctx.orgId);
    const full = ids.length ? await tx.select({ m: t.matchRecords, inv: t.invoices }).from(t.matchRecords)
      .innerJoin(t.invoices, and(eq(t.invoices.orgId, t.matchRecords.orgId), eq(t.invoices.orderId, t.matchRecords.orderId)))
      .where(and(eq(t.matchRecords.orgId, ctx.orgId), inArray(t.matchRecords.orderId, ids))) : [];
    const byId = new Map(full.map(({ m, inv }) => [m.orderId, { inv, rec: { orderId: m.orderId, decision: m.decision as MatchDecision, ruleId: m.ruleId, chain: m.chain, provider: m.provider, ledger: m.ledger, explanation: m.explanation } as StoredRecord, m }]));
    const pageDeposits = deposits ?? await depositsByOrder(tx, ctx.orgId, ids);
    if (!ageFilter) asOf = await asOfOf();
    const rates = ids.length ? await usdRates(tx, ctx.orgId) : [];
    const labelOf = ids.length ? await walletLabels(tx, ctx.orgId) : () => null;
    const pageOffsets = ids.length ? (dated ? offsets : await entityOffsets(tx, ctx.orgId)) : offsets;
    const rows = ids.map((id) => byId.get(id)!).map((r) => paymentRow(label, r, pageDeposits.get(r.rec.orderId) ?? [], asOf, rates, labelOf, (e) => pageOffsets.get(e) ?? null));
    // the stored records of the rows shown, for their record summaries (partsSummaryOf in merchant-ui)
    return { total: filtered.length, shown: shown.length, pages, pageNo, rows, tabCounts, records: ids.map((id) => byId.get(id)!.m) };
  });
}

export async function merchantPaymentDetail(ctx: TenantContext, orderId: string) {
  require(ctx, "read");
  return tenantRead(ctx, async (tx) => {
    const [m] = await tx.select().from(t.matchRecords).where(and(eq(t.matchRecords.orgId, ctx.orgId), eq(t.matchRecords.orderId, orderId)));
    if (!m) throw new AccessDenied(404, "Not found.");
    const [inv] = await tx.select().from(t.invoices).where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.orderId, orderId)));
    if (!inv) throw new AccessDenied(404, "Not found.");
    requireEntity(ctx, inv.entityId);
    const split = splitDifferences(await tx.select().from(t.differences).where(and(eq(t.differences.orgId, ctx.orgId), eq(t.differences.orderId, orderId))).orderBy(asc(t.differences.id)));
    const exceptions = await tx.select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, ctx.orgId), eq(t.reconExceptions.orderId, orderId)));
    const writeoffs = await tx.select().from(t.writeoffProposals).where(and(eq(t.writeoffProposals.orgId, ctx.orgId), eq(t.writeoffProposals.orderId, orderId)));
    const reqIds = writeoffs.map((w) => w.id);
    const approvals = reqIds.length ? await tx.select().from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, "merchant_writeoff"), inArray(t.approvalRequests.subjectId, reqIds))).orderBy(desc(t.approvalRequests.version)) : [];
    const reviews = await tx.select().from(t.matchReviews).where(and(eq(t.matchReviews.orgId, ctx.orgId), eq(t.matchReviews.orderId, orderId)));
    // rc7 phase 3b: the organisation's label, also over a label stored inside an older record's explanation
    const label = await orgLabel(tx, ctx.orgId);
    return {
      label, orderId, invoice: plain(inv), decision: m.decision, decidingStep: m.decidingStep, ruleId: m.ruleId,
      parts: { chain: m.chain, provider: m.provider, bank: m.bank, ledger: m.ledger }, explanation: { ...(m.explanation as Record<string, unknown>), label } as typeof m.explanation, engineVersion: m.engineVersion, inputSha256: m.inputSha256,
      // v1 phase 0: the current decision's differences; rows an earlier run wrote and a later run superseded, apart
      differences: plainForDisplay(split.current), supersededDifferences: plainForDisplay(split.superseded), exceptions, writeoffs: plainForDisplay(writeoffs),
      approvals: approvals.map((a) => ({ id: a.id, version: a.version, status: a.status, requestedBy: a.requestedBy, payloadSha256: a.payloadSha256 })), reviews,
    };
  });
}

export async function exceptionsQueue(ctx: TenantContext) {
  require(ctx, "read");
  return tenantRead(ctx, async (tx) => {
    const open = (await tx.select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, ctx.orgId), sql`${t.reconExceptions.status} <> 'resolved'`)).orderBy(asc(t.reconExceptions.openedAt), asc(t.reconExceptions.id)))
      .filter((e) => inEntityScope(ctx, e.entityId));
    const review = (await storedRecords(tx, ctx.orgId)).filter((r) => inEntityScope(ctx, r.inv.entityId) && r.rec.decision === "suggested_for_review")
      .map((r) => ({ orderId: r.row.orderId, ruleId: r.row.ruleId, attention: (r.row.explanation as { attention?: unknown }).attention ?? null }));
    return { label: await orgLabel(tx, ctx.orgId), exceptions: open.map((e) => ({ id: e.id, orderId: e.orderId, owner: e.ownerRole, reason: e.reason, nextStep: e.nextStep, status: e.status, openedAt: e.openedAt })), needsReview: review };
  });
}

export async function batchBridge(ctx: TenantContext, batchId: string) {
  require(ctx, "read");
  return tenantRead(ctx, async (tx) => {
    const [b] = await tx.select().from(t.settlementBatches).where(and(eq(t.settlementBatches.orgId, ctx.orgId), eq(t.settlementBatches.batchId, batchId)));
    if (!b?.entityId) throw new AccessDenied(404, "Not found.");
    requireEntity(ctx, b.entityId);
    const input = await load(tx, ctx, b.entityId);
    const bridge = reconcile(input).bridges.find((x) => x.batchId === batchId);
    if (!bridge) throw new AccessDenied(404, "Not found.");
    // v3 Step 10 (Batch view): the bank credits on the batch's account the engine could have used, which it chose, any ambiguity and the residual
    const view = batchView(bridge, input.bankLines.filter((l) => bankAccountMatch(l, b.targetBankAccount) !== null));
    return { ...(plain(bridge) as Jsonified<BatchBridge>), label: await orgLabel(tx, ctx.orgId), entityId: b.entityId, cutOffNote: PROVIDER_DAY_NOTE, view: plain(view) as Jsonified<BatchView> };
  });
}

export async function monthEnd(ctx: TenantContext, entityId: string, month: string) {
  require(ctx, "read");
  if (!/^\d{4}-\d{2}$/.test(month)) throw new RequestRefused(422, "BAD_MONTH", "Use YYYY-MM.");
  return tenantRead(ctx, async (tx) => {
    const ent = await entityOnly(tx, ctx, entityId);
    const js = await tx.select().from(t.merchantJournalProposals).where(and(eq(t.merchantJournalProposals.orgId, ctx.orgId), eq(t.merchantJournalProposals.entityId, entityId), sql`${t.merchantJournalProposals.status} <> 'superseded'`)).orderBy(asc(t.merchantJournalProposals.id));
    const inMonth = js.filter((j) => { const d = (j.evidenceRefs as { entryDate: string | null }).entryDate; return d === null || d.startsWith(month); });
    const balances: Record<string, bigint> = {};
    for (const j of inMonth) for (const l of j.lines as { side: string; account: string; amountMinor: string }[]) balances[l.account] = (balances[l.account] ?? 0n) + (l.side === "debit" ? 1n : -1n) * BigInt(l.amountMinor);
    const recs = await storedRecords(tx, ctx.orgId, entityId);
    // v1 (#173): an open balance that needs a rate is not a number: it is left out of the total and counted apart
    const unrated = recs.filter((r) => unknownFiat(r.rec.ledger).open);
    const openAr = recs.filter((r) => !unknownFiat(r.rec.ledger).open).reduce((s, r) => s + BigInt(r.rec.ledger.openBalanceMinor), 0n);
    const orders = new Set(recs.map((r) => r.row.orderId));
    const ex = (await tx.select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, ctx.orgId), sql`${t.reconExceptions.status} <> 'resolved'`))).filter((e) => e.orderId && orders.has(e.orderId));
    const wos = (await tx.select().from(t.writeoffProposals).where(eq(t.writeoffProposals.orgId, ctx.orgId))).filter((w) => orders.has(w.orderId));
    const label = await orgLabel(tx, ctx.orgId);
    return {
      label, entityId, month, currency: ent.functionalCurrency, postingRuleStatus: "pending_sign_off" as const,
      journals: inMonth.map((j) => ({ id: j.id, pattern: j.pattern, status: j.status, postingRuleStatus: j.postingRuleStatus, lines: j.lines, evidence: { ...(j.evidenceRefs as Record<string, unknown>), label } as unknown })),
      balances: Object.fromEntries(Object.entries(balances).map(([k, v]) => [k, v.toString()])), openReceivablesMinor: openAr.toString(), openExceptions: ex.length,
      openReceivablesNeedingRate: { count: unrated.length, orderIds: unrated.map((r) => r.rec.orderId), note: "token-priced invoices whose open balance needs a recorded rate; not included in openReceivablesMinor" },
      writeoffs: { pending: wos.filter((w) => w.status !== "approved" && w.status !== "rejected").length, approved: wos.filter((w) => w.status === "approved").length },
    };
  });
}

/**
 * v3 Step 7: the Close cockpit ("Can I close {month}?"). The month's invoices are those issued in it, by the entity's
 * own calendar (docs/DECISIONS.md B20); open exceptions are those naming one of them, plus open exceptions of the
 * entity that name no invoice (unidentified receipts, chain reorganisations). Counting is in close-cockpit.ts.
 */
/** What is still to explain on an invoice: its open balance, or what the customer paid over it. */
const amountToExplain = (l: { openBalanceMinor?: string | number | null; customerOverpaymentMinor?: string | number | null }) => {
  const open = BigInt(l.openBalanceMinor ?? 0);
  return (open !== 0n ? open : BigInt(l.customerOverpaymentMinor ?? 0)).toString();
};

export async function closeCockpitView(ctx: TenantContext, entityId: string, month: string) {
  require(ctx, "read");
  if (!/^\d{4}-\d{2}$/.test(month)) throw new RequestRefused(422, "BAD_MONTH", "Use YYYY-MM.");
  return tenantRead(ctx, async (tx) => {
    const ent = await entityOnly(tx, ctx, entityId);
    const recs = (await storedRecords(tx, ctx.orgId, entityId)).filter((r) => localDate(r.inv.issuedAt.toISOString(), ent.utcOffsetMinutes).startsWith(month));
    const orders = new Set(recs.map((r) => r.row.orderId));
    const byPerson = await closedOrders(tx, ctx.orgId, [...orders]);
    const ex = (await tx.select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, ctx.orgId), sql`${t.reconExceptions.status} <> 'resolved'`)).orderBy(asc(t.reconExceptions.id)))
      .filter((e) => (e.orderId ? orders.has(e.orderId) : e.entityId === entityId));
    const ruleOf = new Map(recs.map((r) => [r.row.orderId, r.row.ruleId]));
    const dup = await duplicateOrders(tx, ctx.orgId, recs.map((r) => r.row));
    // B279: the same rule as the queue (queueRule), so a transfer no invoice claims (a look-alike address) is named by
    // its own stored rule here too, not "Not classified"
    const ruleFor = (e: { status: string; orderId: string | null; exceptionRuleId: string | null }) => queueRule(e, e.orderId ? ruleOf.get(e.orderId) ?? null : null);
    const exType = (e: { id: string; status: string; orderId: string | null; exceptionRuleId: string | null; ownerRole: string }) =>
      exceptionType({ id: e.id, orderId: e.orderId, ruleId: ruleFor(e), ownerRole: e.ownerRole, duplicate: !!e.orderId && dup.has(e.orderId) });
    const model = closeCockpit(
      recs.map((r) => ({ orderId: r.row.orderId, decision: r.rec.decision, ruleId: r.row.ruleId, closedByPerson: byPerson.has(r.row.orderId),
        openBalanceMinor: unknownFiat(r.rec.ledger).open ? null : amountToExplain(r.rec.ledger),
        creditedMinor: unknownFiat(r.rec.ledger).invoice ? null : String(r.rec.ledger.creditedMinor ?? 0) })),
      ex.map((e) => ({ id: e.id, orderId: e.orderId, ruleId: ruleFor(e), ownerRole: e.ownerRole, duplicate: !!e.orderId && dup.has(e.orderId) })),
    );
    const lastRunAt = recs.map((r) => r.row.computedAt.toISOString()).sort().at(-1) ?? null;
    // v3 D3: the oldest open exception per type, for the age on the "Blockers to close" card
    const oldestOpenedAt: Record<string, string> = {};
    for (const e of ex) {
      const type = exType(e);
      const at = e.openedAt.toISOString();
      if (!oldestOpenedAt[type] || at < oldestOpenedAt[type]) oldestOpenedAt[type] = at;
    }
    // open payments that no open exception names: suggested matches waiting for a person's review
    const exOrders = new Set(ex.map((e) => e.orderId).filter((x): x is string => !!x));
    const awaitingReview = model.orderIds.open.filter((id) => orders.has(id) && !exOrders.has(id)).length;
    // v3 D3 part 3: the "Needs attention" rows (open exceptions + suggested matches waiting for a person), from the same records
    const recOf = new Map(recs.map((r) => [r.row.orderId, r]));
    const pending = ex.length ? new Set((await tx.select({ subjectId: t.approvalRequests.subjectId }).from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId),
      eq(t.approvalRequests.subjectKind, "merchant_resolution"), eq(t.approvalRequests.status, "pending"), inArray(t.approvalRequests.subjectId, ex.map((e) => e.id))))).map((p) => p.subjectId)) : new Set<string>();
    const money = (orderId: string | null) => {
      const r = orderId ? recOf.get(orderId) : undefined;
      if (!r) return { invoiceMinor: null, receivedMinor: null, residualMinor: null };
      const u = unknownFiat(r.rec.ledger);
      return { invoiceMinor: u.invoice ? null : String(r.rec.ledger.invoice.amountMinor), receivedMinor: u.invoice ? null : String(r.rec.ledger.creditedMinor ?? 0), residualMinor: signedResidual(r.rec.ledger, u.open || u.overpaid) };
    };
    const attention: Omit<AttentionItem, "rail">[] = [
      ...ex.map((e) => ({ exceptionId: e.id, orderId: e.orderId, status: (e.status === "in_review" ? "in_review" : "open") as AttentionItem["status"], awaitingApproval: pending.has(e.id),
        typeLabel: exceptionTypeLabel(exType(e)),
        owner: e.ownerRole, openedAt: e.openedAt.toISOString(), ...money(e.orderId) })),
      ...recs.filter((r) => r.rec.decision === "suggested_for_review" && !exOrders.has(r.row.orderId)).map((r) => ({ exceptionId: null, orderId: r.row.orderId, status: "review" as const, awaitingApproval: false,
        typeLabel: "Suggested match", owner: (r.rec.explanation as { attention?: { owner?: string } }).attention?.owner ?? "Unassigned", openedAt: r.row.computedAt.toISOString(), ...money(r.row.orderId) })),
    ];
    // B233 (mockup 01 "Unreconciled invoices 27 · 61,905.00 USD · oldest 9 days"): the invoice amount and issue date of
    // each open or missing-data invoice; an invoice whose value needs a rate, or is in another currency, has no amount
    const unreconciledIds = new Set([...model.orderIds.open, ...model.orderIds.missing]);
    const unreconciledInvoices = recs.filter((r) => unreconciledIds.has(r.row.orderId)).map((r) => ({
      orderId: r.row.orderId, issuedAt: r.inv.issuedAt.toISOString(),
      invoiceMinor: unknownFiat(r.rec.ledger).invoice || r.rec.ledger?.invoice?.amountMinor == null || (r.rec.ledger.invoice.currency && r.rec.ledger.invoice.currency !== ent.functionalCurrency) ? null : String(r.rec.ledger.invoice.amountMinor) }));
    return { label: await orgLabel(tx, ctx.orgId), entityId, month, currency: ent.functionalCurrency, lastRunAt, oldestOpenedAt, awaitingReview, attention, unreconciledInvoices, ...model };
  });
}

/** Provider console: aggregates of the provider's own merchants only (SECURITY DEFINER function). */
export async function providerConsole(ctx: TenantContext) {
  require(ctx, "provider_console");
  return tenantRead(ctx, async (tx) => {
    const r = await tx.execute(sql`select merchant_org_id, merchant_name, payments::int, auto_matched::int, exceptions_open::int, oldest_open_exception_at, last_ingestion_at, grant_scope from provider_merchant_health(${ctx.orgId}) order by merchant_name`);
    const [org] = await tx.select({ theme: t.organizations.theme, name: t.organizations.name }).from(t.organizations).where(eq(t.organizations.id, ctx.orgId));
    return { label: await orgLabel(tx, ctx.orgId), provider: org?.name ?? ctx.orgName, theme: org?.theme ?? null, merchants: r.rows };
  });
}

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export async function pilotMetrics(ctx: TenantContext) {
  require(ctx, "read");
  return tenantRead(ctx, async (tx) => {
    const recs = (await storedRecords(tx, ctx.orgId)).filter((r) => inEntityScope(ctx, r.inv.entityId));
    const auto = recs.filter((r) => r.rec.decision === "matched" || r.rec.decision === "matched_with_difference").length;
    const inScope = new Set(recs.map((r) => r.row.orderId));
    const reviews = (await tx.select().from(t.matchReviews).where(eq(t.matchReviews.orgId, ctx.orgId))).filter((r) => ctx.entityScope === null || inScope.has(r.orderId));
    const ex = (await tx.select().from(t.reconExceptions).where(eq(t.reconExceptions.orgId, ctx.orgId))).filter((e) => inEntityScope(ctx, e.entityId));
    // v1 phase 0: still-open exceptions per 100 reconciled payments (exception-rate.ts), batch not tied apart
    const rate = exceptionRate(exceptionRateCounts(recs.map((r) => ({ orderId: r.rec.orderId, ruleId: r.rec.ruleId, creditedMinor: String(r.rec.ledger.creditedMinor ?? 0) })), ex));
    const resolved = ex.filter((e) => e.closedAt).map((e) => (e.closedAt!.getTime() - e.openedAt.getTime()) / 60_000);
    const entities = (await tx.select({ id: t.merchantEntities.id }).from(t.merchantEntities).where(eq(t.merchantEntities.orgId, ctx.orgId)).orderBy(asc(t.merchantEntities.id))).filter((e) => inEntityScope(ctx, e.id));
    let batches = 0, tied = 0;
    for (const e of entities) { const b = reconcile(await load(tx, ctx, e.id)).bridges; batches += b.length; tied += b.filter((x) => x.tied).length; }
    const minutes = await tx.select({ n: sql<number>`coalesce(sum(${t.pilotTimeLog.minutes}), 0)::int` }).from(t.pilotTimeLog).where(eq(t.pilotTimeLog.orgId, ctx.orgId));
    const pct = (a: number, b: number) => (b ? Math.round((a * 1000) / b) / 10 : null);
    // v3 Step 10 (Admin pilot metrics): time to first result and an hours-saved estimate, from this organisation's own records
    // per entity in the member's scope (an entity-scoped member never sees another entity's dates); then the earliest
    const ups = await tx.select({ entityId: t.uploads.entityId, at: sql<Date | null>`min(${t.uploads.createdAt})` }).from(t.uploads).where(eq(t.uploads.orgId, ctx.orgId)).groupBy(t.uploads.entityId);
    const runs = await tx.select({ entityId: t.reconciliationRuns.entityId, at: sql<Date | null>`min(${t.reconciliationRuns.finishedAt})` }).from(t.reconciliationRuns)
      .where(and(eq(t.reconciliationRuns.orgId, ctx.orgId), sql`${t.reconciliationRuns.status} <> 'failed'`)).groupBy(t.reconciliationRuns.entityId);
    const earliest = (xs: { entityId: string | null; at: Date | string | null }[]) => xs.filter((x) => x.at && (x.entityId === null ? ctx.entityScope === null : inEntityScope(ctx, x.entityId)))
      .map((x) => new Date(x.at!).toISOString()).sort()[0] ?? null;
    const estimates = pilotEstimates({ firstUploadAt: earliest(ups), firstResultAt: earliest(runs), minutesLogged: minutes[0]?.n ?? 0, handledByPerson: resolved.length, matchedAutomatically: auto });
    return {
      estimates,
      label: await orgLabel(tx, ctx.orgId), payments: recs.length, autoMatchedPct: pct(auto, recs.length),
      reviewedSample: reviews.length, wrongInSample: reviews.filter((r) => r.verdict === "wrong").length,
      exceptionsPer100: rate.per100, exceptionRate: rate, medianMinutesToResolve: median(resolved),
      batches, batchesTiedToTheCent: tied, minutesLogged: minutes[0]?.n ?? 0,
    };
  });
}

export async function recordMatchReview(ctx: TenantContext, orderId: string, input: { verdict: "correct" | "wrong"; note?: string }, idempotencyKey?: string) {
  require(ctx, "review_match");
  const v = z.object({ verdict: z.enum(["correct", "wrong"]), note: z.string().trim().max(1000).optional() }).strict().parse(input);
  // rc6 phase 8: with an Idempotency-Key (the API always sends one) a retried request replays the first answer
  if (idempotencyKey !== undefined) {
    const key = IdempotencyKey.parse(idempotencyKey);
    return (await tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "merchant_match_review", orderId, ...v }, async () => ({ status: 200, body: await reviewMatch(tx, ctx, orderId, v) })))).body;
  }
  return tenantTx(ctx, (tx) => reviewMatch(tx, ctx, orderId, v));
}

async function reviewMatch(tx: Tx, ctx: TenantContext, orderId: string, v: { verdict: "correct" | "wrong"; note?: string }) {
  const [m] = await tx.select({ id: t.matchRecords.orderId }).from(t.matchRecords).where(and(eq(t.matchRecords.orgId, ctx.orgId), eq(t.matchRecords.orderId, orderId)));
  if (!m) throw new AccessDenied(404, "Not found.");
  await requireOrderEntity(tx, ctx, orderId);
  await tx.insert(t.matchReviews).values({ orgId: ctx.orgId, orderId, reviewerUserId: ctx.userId, verdict: v.verdict, note: v.note ?? null })
    .onConflictDoUpdate({ target: [t.matchReviews.orgId, t.matchReviews.orderId, t.matchReviews.reviewerUserId], set: { verdict: v.verdict, note: v.note ?? null, reviewedAt: stampNow() } });
  await serverAudit(tx, ctx, "merchant_match_reviewed", "payment", orderId, `Match marked ${v.verdict}`, v);
  return { label: await orgLabel(tx, ctx.orgId), orderId, verdict: v.verdict };
}

export async function logMinutes(ctx: TenantContext, input: { day: string; minutes: number; note?: string }, idempotencyKey?: string) {
  require(ctx, "read");
  const v = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), minutes: z.number().int().min(0).max(1440), note: z.string().trim().max(500).optional() }).strict().parse(input);
  const insert = async (tx: Tx) => {
    const [row] = await tx.insert(t.pilotTimeLog).values({ orgId: ctx.orgId, userId: ctx.userId, day: v.day, minutes: v.minutes, note: v.note ?? null }).returning({ id: t.pilotTimeLog.id });
    return { label: await orgLabel(tx, ctx.orgId), id: row.id };
  };
  // rc6 phase 8: with an Idempotency-Key (the API always sends one) a retried request does not log the minutes twice
  if (idempotencyKey !== undefined) {
    const key = IdempotencyKey.parse(idempotencyKey);
    return (await tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "pilot_minutes", ...v }, async () => ({ status: 201, body: await insert(tx) })))).body;
  }
  return tenantTx(ctx, insert);
}
