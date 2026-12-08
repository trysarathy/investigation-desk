import "server-only";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { NETWORKS } from "@/lib/clearline/merchant/config";
import { FINDING_WORDS, classifyTransfer, type ChainCheckFinding, type VerifyChainClient } from "@/lib/clearline/merchant/chain";
import type { NetworkId } from "@/lib/clearline/merchant/types";
import * as t from "./db/schema";
import { neonLoginUrl } from "./db/neon-logins";
import { can } from "./authz";
import { orgDataMode, verifyChainForEntity, verifyClientFromEnv } from "./chain-verify";
import { queueRecheck } from "./chain-check-queue";
import { runReconciliation } from "./merchant";
import { AccessDenied, requireEntity, resolveTenant, type TenantContext, withTenant } from "./tenant";
import { RequestRefused } from "./errors";

/**
 * feat/chain-live: the chain-check worker. "Run reconciliation" (live chain reads on) queues one job per payment
 * (chain-check-queue.ts, drizzle/0104) and answers at once; this module does the jobs in short passes:
 *
 * - One pass finishes inside INVOCATION_MS (9 s, under the 10 s target): it claims due jobs one at a time while at least
 *   MIN_START_MS is left, and gives each job's chain reads min(CALL_MS = 8 s, what is left − RESERVE_MS) through the
 *   budgeted client (budget.ts): a read past its deadline is cancelled and counted unavailable, never waited for.
 * - A job whose reads were all answered is done. One with an unavailable read is retried with a growing wait
 *   (RETRY_DELAYS_MS: 10 s, 30 s, 90 s) up to max_attempts (4: the first try and 3 retries), then failed, with a
 *   plain-English last_error (never a URL, a key or an address). A read cut short only because this pass ran out of
 *   time does not use up an attempt.
 * - Fallback across providers and the per-request timeout and retries are the live readers' own (client.ts,
 *   fallback.ts, resilience.ts): ETHEREUM_RPC_URL / CLEARLINE_CHAIN_ETHEREUM_RPC_URL_1/_2, TRONGRID_API_KEY /
 *   CLEARLINE_CHAIN_TRON_RPC_URL_1/_2.
 * - Cache by transaction hash: a transaction whose stored facts are all final is never read again (chain-verify.ts), and
 *   within a pass every job shares one client and so its in-memory fact cache.
 * - When an entity has no open job left and some finished job is not reconciled yet, the pass re-runs the entity's
 *   reconciliation (the existing matching, no chain step) so the payments' verdicts update, and marks the jobs.
 * - It acts as a member: the member's own page while a run is in progress (POST /api/control/merchant/chain-checks), or
 *   the cron route (runDueChainChecks) as the member who queued the jobs, found through the jobs login. Every write is
 *   under row-level security; the member's access is checked again (a member who lost access processes nothing).
 */

export const INVOCATION_MS = 9_000;
export const CALL_MS = 8_000;
export const MIN_START_MS = 2_500;
export const RESERVE_MS = 1_000;
export const STALE_LOCK_MS = 120_000;
export const RETRY_DELAYS_MS = [10_000, 30_000, 90_000] as const;
export const retryDelayMs = (attempts: number) => RETRY_DELAYS_MS[Math.min(Math.max(attempts, 1), RETRY_DELAYS_MS.length) - 1];

const NETWORK_NAME: Record<string, string> = Object.fromEntries(NETWORKS.map((n) => [n.network, n.name]));

/** A reader's reason (redacted, technical) in plain English, for a person. Never echoes the reason itself. */
export function plainChainError(reasons: readonly string[]): string {
  const r = reasons.join(" | ");
  const net = /tron/i.test(r) ? "Tron" : /ethereum|eth_/i.test(r) ? "Ethereum" : "the blockchain";
  if (/is not set|not configured|no live chain reader|reads are off|live chain mode is off/i.test(r)) return `Chain checks for ${net} aren't set up yet: the data provider key or URL is missing. An admin needs to add it.`;
  if (/used up/i.test(r)) return "This pass ran out of time before reading this payment. It will be read in the next pass.";
  if (/longer than|timed out|timeout/i.test(r)) return `The ${net === "the blockchain" ? "blockchain" : net} data provider didn't answer within 8 seconds.`;
  if (/\b429\b|rate.?limit/i.test(r)) return `The ${net === "the blockchain" ? "blockchain" : net} data provider is limiting how often we can ask.`;
  if (/\bHTTP [45]\d\d\b|failed|refused|ECONN|ENOTFOUND|network/i.test(r)) return `The ${net === "the blockchain" ? "blockchain" : net} data provider returned an error.`;
  return "The blockchain could not be read for this payment.";
}

export type ChainCheckJob = typeof t.chainCheckJobs.$inferSelect;
export interface CheckSummary { findings: { finding: ChainCheckFinding; words: string; network: string; amount?: string; symbol?: string }[]; facts: number; final: number; pending: number; conflicting: number }

export interface ProcessOptions {
  /** Only this entity's jobs (the run page polls for its entity). */
  entityId?: string;
  /** The chain client (tests); default: from the environment, one per pass. */
  client?: VerifyChainClient;
  /** Milliseconds clock (tests). */
  clock?: () => number;
  /** The pass ends by this instant (ms); default now + INVOCATION_MS. */
  deadline?: number;
  /** Re-run the reconciliation of entities whose checks are finished (default true). */
  reconcile?: boolean;
  maxJobs?: number;
}
export interface PassResult { processed: number; done: number; retried: number; failed: number; reconciled: string[]; stoppedForTime: boolean }

const tx = <T>(ctx: TenantContext, fn: Parameters<typeof withTenant<T>>[1]) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn);

/** Claim the next due job of the organisation (optionally one entity): queued and due, or running with a stale lock. */
async function claim(ctx: TenantContext, now: Date, entityId?: string): Promise<ChainCheckJob | null> {
  return tx(ctx, async (db) => {
    const stale = new Date(now.getTime() - STALE_LOCK_MS);
    const r = await db.execute(sql`
      update chain_check_jobs j set status = 'running', locked_at = ${now}, attempts = least(j.attempts + 1, j.max_attempts)
      where (j.org_id, j.id) = (
        select org_id, id from chain_check_jobs
        where org_id = ${ctx.orgId} ${entityId ? sql`and entity_id = ${entityId}` : sql``}
          and ((status = 'queued' and run_after <= ${now}) or (status = 'running' and locked_at < ${stale}))
        order by run_after, created_at, id limit 1 for update skip locked)
      returning j.id`);
    const id = (r.rows[0] as { id?: string } | undefined)?.id;
    if (!id) return null;
    const [job] = await db.select().from(t.chainCheckJobs).where(and(eq(t.chainCheckJobs.orgId, ctx.orgId), eq(t.chainCheckJobs.id, String(id))));
    return job ?? null;
  });
}

function summarise(r: Awaited<ReturnType<typeof verifyChainForEntity>>): CheckSummary {
  const required = (n: string) => BigInt(NETWORKS.find((x) => x.network === n)?.confirmationsRequired ?? Number.MAX_SAFE_INTEGER);
  const expected = r.checked?.networks.length === 1 ? (r.checked.networks[0] as NetworkId) : undefined;
  const findings = (r.checked?.transfers ?? []).map((x) => {
    const f = classifyTransfer(x, expected, required(x.network));
    return { finding: f.finding, words: FINDING_WORDS[f.finding], network: NETWORK_NAME[x.network] ?? x.network, ...(f.amount ? { amount: f.amount } : {}), ...(f.token ? { symbol: f.token.symbol } : {}) };
  });
  return { findings, facts: r.facts, final: r.final, pending: r.pending, conflicting: r.conflicting };
}

/** Do one claimed job: read the payment's chain targets within `budgetMs`, then finish, retry or fail it. */
async function runJob(ctx: TenantContext, job: ChainCheckJob, client: VerifyChainClient, budgetMs: number, now: () => Date): Promise<"done" | "retried" | "failed"> {
  const shortened = budgetMs < CALL_MS;
  let reasons: string[] = [];
  let summary: CheckSummary | null = null;
  try {
    const r = await verifyChainForEntity(ctx, job.entityId, client, { orderIds: [job.orderId], budget: { totalMs: budgetMs, callMs: Math.min(CALL_MS, budgetMs) } });
    if (r.unavailable > 0) reasons = r.unavailableReasons?.length ? r.unavailableReasons : ["unavailable"];
    else summary = summarise(r);
  } catch (e) {
    if (e instanceof AccessDenied) throw e;
    reasons = ["failed"];
  }
  const at = now();
  const mine = and(eq(t.chainCheckJobs.orgId, ctx.orgId), eq(t.chainCheckJobs.id, job.id), eq(t.chainCheckJobs.status, "running"));
  if (summary) {
    await tx(ctx, (db) => db.update(t.chainCheckJobs).set({ status: "done", finishedAt: at, lockedAt: null, lastError: null, result: summary }).where(mine));
    return "done";
  }
  // a read cut short only because this pass ran out of time does not use up an attempt
  const timeOnly = shortened && reasons.every((x) => /longer than|used up/i.test(x));
  const attempts = timeOnly ? Math.max(job.attempts - 1, 0) : job.attempts;
  const message = plainChainError(reasons);
  if (attempts >= job.maxAttempts) {
    await tx(ctx, (db) => db.update(t.chainCheckJobs).set({ status: "failed", attempts, finishedAt: at, lockedAt: null,
      lastError: `${message} Tried ${attempts} times; use "Re-check chain" to try again.`.slice(0, 300) }).where(mine));
    return "failed";
  }
  await tx(ctx, (db) => db.update(t.chainCheckJobs).set({ status: "queued", attempts, lockedAt: null, runAfter: new Date(at.getTime() + (timeOnly ? 0 : retryDelayMs(attempts))),
    lastError: `${message} Trying again automatically (attempt ${attempts + 1} of ${job.maxAttempts}).`.slice(0, 300) }).where(mine));
  return "retried";
}

/** Entities with no open job left and some finished job not yet reconciled: re-run their matching, mark the jobs. */
async function reconcileFinished(ctx: TenantContext, entityId: string | undefined, deadline: number, clock: () => number): Promise<string[]> {
  const due = await tx(ctx, async (db) => (await db.execute(sql`
    select distinct entity_id from chain_check_jobs f
    where f.org_id = ${ctx.orgId} ${entityId ? sql`and f.entity_id = ${entityId}` : sql``} and f.status in ('done','failed') and f.reconciled_at is null
      and not exists (select 1 from chain_check_jobs o where o.org_id = f.org_id and o.entity_id = f.entity_id and o.status in ('queued','running'))`)).rows as { entity_id: string }[]);
  const out: string[] = [];
  for (const { entity_id: e } of due) {
    if (deadline - clock() < MIN_START_MS && out.length) break; // one at least: matching reads the database only
    const startedAt = new Date();
    await runReconciliation(ctx, e, `chain-checks-${randomUUID()}`, { chainChecks: "skip" });
    await tx(ctx, (db) => db.update(t.chainCheckJobs).set({ reconciledAt: new Date() }).where(and(eq(t.chainCheckJobs.orgId, ctx.orgId), eq(t.chainCheckJobs.entityId, e),
      inArray(t.chainCheckJobs.status, ["done", "failed"]), isNull(t.chainCheckJobs.reconciledAt), sql`${t.chainCheckJobs.finishedAt} <= ${startedAt}`)));
    out.push(e);
  }
  return out;
}

/** One pass of the worker for one member's organisation. Never runs past `deadline`; a member who may not reconcile does nothing. */
export async function processChainChecks(ctx: TenantContext, o: ProcessOptions = {}): Promise<PassResult> {
  const clock = o.clock ?? Date.now;
  const deadline = o.deadline ?? clock() + INVOCATION_MS;
  const out: PassResult = { processed: 0, done: 0, retried: 0, failed: 0, reconciled: [], stoppedForTime: false };
  if (!can(ctx.role, "merchant_reconcile")) return out;
  if (o.entityId) requireEntity(ctx, o.entityId);
  let client = o.client;
  for (let i = 0; i < (o.maxJobs ?? 50); i++) {
    const left = deadline - clock();
    if (left < MIN_START_MS) { out.stoppedForTime = true; break; }
    const job = await claim(ctx, new Date(clock()), o.entityId);
    if (!job) break;
    client ??= verifyClientFromEnv(process.env, await orgDataMode(ctx));
    const budget = Math.min(CALL_MS, deadline - clock() - RESERVE_MS);
    out[await runJob(ctx, job, client, Math.max(budget, 500), () => new Date(clock()))]++;
    out.processed++;
  }
  if (o.reconcile !== false) out.reconciled = await reconcileFinished(ctx, o.entityId, deadline, clock);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Status for the UI
// ---------------------------------------------------------------------------------------------

export interface ChainCheckView { orderId: string; status: ChainCheckJob["status"]; attempts: number; maxAttempts: number; error: string | null; result: CheckSummary | null; updatedAt: string }
export interface EntityChainProgress { entityId: string; checked: number; total: number; failed: number; inProgress: boolean; awaitingMatch: boolean; latest: ChainCheckView[] }

const viewOf = (j: ChainCheckJob): ChainCheckView => ({ orderId: j.orderId, status: j.status, attempts: j.attempts, maxAttempts: j.maxAttempts, error: j.lastError,
  result: (j.result as CheckSummary | null) ?? null, updatedAt: (j.finishedAt ?? j.lockedAt ?? j.createdAt).toISOString() });

/** An entity's current chain-check progress: x of y checked among the jobs not yet reconciled (plus the latest batch's). */
export async function entityChainProgress(ctx: TenantContext, entityId: string): Promise<EntityChainProgress> {
  requireEntity(ctx, entityId);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (db) => {
    const [latest] = await db.select({ batchId: t.chainCheckJobs.batchId }).from(t.chainCheckJobs)
      .where(and(eq(t.chainCheckJobs.orgId, ctx.orgId), eq(t.chainCheckJobs.entityId, entityId))).orderBy(desc(t.chainCheckJobs.createdAt)).limit(1);
    const rows = latest ? await db.select().from(t.chainCheckJobs).where(and(eq(t.chainCheckJobs.orgId, ctx.orgId), eq(t.chainCheckJobs.entityId, entityId),
      sql`(${t.chainCheckJobs.reconciledAt} is null or ${t.chainCheckJobs.batchId} = ${latest.batchId})`)).orderBy(asc(t.chainCheckJobs.createdAt)) : [];
    const open = rows.filter((r) => r.status === "queued" || r.status === "running").length;
    return {
      entityId, total: rows.length, checked: rows.length - open, failed: rows.filter((r) => r.status === "failed").length,
      inProgress: open > 0, awaitingMatch: open === 0 && rows.some((r) => r.reconciledAt === null),
      latest: rows.filter((r) => r.status === "failed").slice(0, 5).map(viewOf),
    };
  }, { read: true });
}

/** One payment's latest chain check (or null when it never had one). */
export async function paymentChainCheck(ctx: TenantContext, orderId: string): Promise<ChainCheckView | null> {
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (db) => {
    const [j] = await db.select().from(t.chainCheckJobs).where(and(eq(t.chainCheckJobs.orgId, ctx.orgId), eq(t.chainCheckJobs.orderId, orderId)))
      .orderBy(desc(t.chainCheckJobs.createdAt)).limit(1);
    return j ? viewOf(j) : null;
  }, { read: true });
}

/** The latest check of each of these payments (the payment list's "Checking chain…"). */
export async function paymentChainChecks(ctx: TenantContext, orderIds: readonly string[]): Promise<Map<string, ChainCheckView>> {
  if (!orderIds.length) return new Map();
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (db) => {
    const rows = await db.select().from(t.chainCheckJobs).where(and(eq(t.chainCheckJobs.orgId, ctx.orgId), inArray(t.chainCheckJobs.orderId, [...orderIds])))
      .orderBy(asc(t.chainCheckJobs.createdAt));
    return new Map(rows.map((r) => [r.orderId, viewOf(r)]));
  }, { read: true });
}

/** "Re-check chain" on a payment: queue a check for it now (a payment with an open check keeps it). */
export async function recheckPayment(ctx: TenantContext, orderId: string) {
  if (!can(ctx.role, "merchant_reconcile")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (db) => {
    const [inv] = await db.select({ entityId: t.invoices.entityId }).from(t.invoices).where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.orderId, orderId)));
    if (!inv?.entityId) throw new AccessDenied(404, "Not found.");
    requireEntity(ctx, inv.entityId);
    const [org] = await db.select({ dataMode: t.organizations.dataMode }).from(t.organizations).where(eq(t.organizations.id, ctx.orgId));
    if (org?.dataMode !== "live") throw new RequestRefused(409, "NOT_LIVE", "Chain re-checks are for live data only; sample and demo data use recorded chain facts.");
    const r = await queueRecheck(db, ctx, inv.entityId, orderId);
    return { status: r.queued ? 202 : 200, body: { orderId, entityId: inv.entityId, jobId: r.jobId, queued: r.queued } };
  });
}

// ---------------------------------------------------------------------------------------------
// Cron: every member with due jobs, through the jobs login
// ---------------------------------------------------------------------------------------------

/** Constant-time comparison of the cron's Authorization header with "Bearer <CRON_SECRET>"; off without a secret of 16+ characters. */
export function cronAuthorised(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 16) return false;
  const want = Buffer.from(`Bearer ${secret}`), got = Buffer.from(header ?? "");
  return got.length === want.length && timingSafeEqual(got, want);
}

type QueueDb = NodePgDatabase<Record<string, never>>;
declare global { var __clearlineChainJobsDb: QueueDb | undefined }

/** The jobs login (never the owner): CLEARLINE_DB_FROM_NEON with CLEARLINE_JOBS_PASSWORD, or DATABASE_JOBS_URL. Null when neither is set. */
export function chainJobsDatabase(env: Record<string, string | undefined> = process.env): QueueDb | null {
  if (globalThis.__clearlineChainJobsDb) return globalThis.__clearlineChainJobsDb;
  const url = neonLoginUrl("jobs", env) ?? env.DATABASE_JOBS_URL;
  if (!url) return null;
  globalThis.__clearlineChainJobsDb = drizzle(new Pool({ connectionString: url, max: 2, statement_timeout: 5_000 }));
  return globalThis.__clearlineChainJobsDb;
}

type Principal = { slug: string; user_id: string; name: string; email: string };

/** The cron pass: for each (organisation, entity, member) with due work, act as that member until the deadline. */
export async function runDueChainChecks(queue: QueueDb, o: Omit<ProcessOptions, "entityId"> = {}): Promise<PassResult & { members: number }> {
  const clock = o.clock ?? Date.now;
  const deadline = o.deadline ?? clock() + INVOCATION_MS;
  const total: PassResult & { members: number } = { processed: 0, done: 0, retried: 0, failed: 0, reconciled: [], stoppedForTime: false, members: 0 };
  const due = (await queue.execute(sql`select org_id, entity_id, requested_by from chain_checks_due(${new Date(clock())}, 20)`)).rows as { org_id: string; entity_id: string; requested_by: string }[];
  for (const d of due) {
    if (deadline - clock() < MIN_START_MS) { total.stoppedForTime = true; break; }
    const p = (await queue.execute(sql`select * from jobs_requester_principal(${d.org_id}::uuid, ${d.requested_by})`)).rows[0] as Principal | undefined;
    if (!p) continue; // the member left: their jobs wait for someone who may run them ("Re-check chain")
    let ctx: TenantContext;
    try { ctx = await resolveTenant({ userId: p.user_id, name: p.name, email: p.email }, p.slug); } catch { continue; }
    const r = await processChainChecks(ctx, { ...o, entityId: d.entity_id, deadline, clock }).catch((e) => { if (e instanceof AccessDenied) return null; throw e; });
    if (!r) continue;
    total.members++;
    for (const k of ["processed", "done", "retried", "failed"] as const) total[k] += r[k];
    total.reconciled.push(...r.reconciled);
    total.stoppedForTime ||= r.stoppedForTime;
  }
  return total;
}
