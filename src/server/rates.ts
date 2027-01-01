import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { FIAT_DECIMALS } from "@/lib/clearline/merchant/config";
import { rateText, readRate, type RateToRecord } from "@/lib/clearline/merchant/daily-rate";
import { can } from "./authz";
import { Decision, IdempotencyKey, canonical, idempotent, serverAudit } from "./control";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { RequestRefused } from "./errors";
import { recordApprovalStatement } from "./integrity/approval-statement";
import { stampNow } from "./live-clock";
import { normRate } from "./merchant-store";
import { AccessDenied, inEntityScope, requireEntity, withTenant, type TenantContext } from "./tenant";

/**
 * v4 P3 (B100): recording an exchange rate. A recorded rate values every payment of the 24 hours after it, so one person
 * proposes it with its source and a DIFFERENT Approver approves that exact version (approval_requests kind
 * 'merchant_rate'). Only then is it written to fx_rates, which is where the engine, the workbench and the payments list
 * already read. A recorded rate is never edited or removed here.
 */
const KIND = "merchant_rate";
const inTx = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>, read = false) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn, read ? { read: true } : undefined);
const need = (ctx: TenantContext, p: Parameters<typeof can>[1]) => { if (!can(ctx.role, p)) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`); };
const subjectOf = (r: RateToRecord) => `rate:${r.entityId}:${r.pair}:${r.observedAt}`;
const symbolsOf = async (tx: Tx) => [...new Set((await tx.select({ s: t.tokenConfig.symbol }).from(t.tokenConfig)).map((x) => x.s))].filter((s) => /^[A-Z]{3,4}$/.test(s)).sort();

export const RateProposal = z.object({
  entityId: z.string().min(1).max(64), symbol: z.string().min(1).max(12), currency: z.string().length(3), rate: z.string().min(1).max(30),
  date: z.string().max(10), time: z.string().max(5), source: z.string().max(300),
}).strict();

/** Clearline never chooses between two rates of one pair at one instant, so a second one is refused, whatever its source. */
async function refuseTaken(tx: Tx, orgId: string, r: RateToRecord) {
  const same = await tx.select().from(t.fxRates).where(and(eq(t.fxRates.orgId, orgId), eq(t.fxRates.pair, r.pair), eq(t.fxRates.observedAt, new Date(r.observedAt))));
  const hit = same.find((x) => x.entityId === null || x.entityId === r.entityId || x.source === r.source);
  if (hit) throw new RequestRefused(409, "RATE_EXISTS", `A ${r.pair} rate is already recorded for that moment (${normRate(hit.rate)}, ${hit.source}). A recorded rate is not changed; record another one for a later time.`);
}

export async function proposeRate(ctx: TenantContext, input: z.input<typeof RateProposal>, idempotencyKey: string) {
  need(ctx, "merchant_investigate");
  const i = RateProposal.parse(input), key = IdempotencyKey.parse(idempotencyKey);
  requireEntity(ctx, i.entityId);
  return inTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "rate_propose", ...i }, async () => {
    const [ent] = await tx.select().from(t.merchantEntities).where(and(eq(t.merchantEntities.orgId, ctx.orgId), eq(t.merchantEntities.id, i.entityId)));
    if (!ent) throw new AccessDenied(404, "Not found.");
    const now = stampNow(), r = readRate(i, { symbols: await symbolsOf(tx), utcOffsetMinutes: ent.utcOffsetMinutes, now: now.toISOString() });
    if (!r.ok) throw new RequestRefused(422, r.code, r.message);
    await refuseTaken(tx, ctx.orgId, r.value);
    const subjectId = subjectOf(r.value), mine = and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, KIND), eq(t.approvalRequests.subjectId, subjectId));
    const prior = await tx.select().from(t.approvalRequests).where(mine).for("update");
    await tx.update(t.approvalRequests).set({ status: "superseded", closedAt: now }).where(and(mine, eq(t.approvalRequests.status, "pending")));
    const payload = { ...r.value, version: prior.reduce((m, x) => Math.max(m, x.version), 0) + 1 }, payloadSha256 = createHash("sha256").update(canonical(payload)).digest("hex");
    const [req] = await tx.insert(t.approvalRequests).values({ orgId: ctx.orgId, subjectKind: KIND, subjectId, version: payload.version, payload, payloadSha256, requestedBy: ctx.userId }).returning();
    await serverAudit(tx, ctx, "merchant_rate_requested", "fx_rate", subjectId, `Exchange rate ${rateText(payload.pair, payload.rate)} from ${payload.observedAt} (${payload.source}) submitted for a second person's approval`, { requestId: req.id, payloadSha256 });
    return { status: 201, body: { requestId: req.id, payloadSha256, ...payload } };
  }));
}

/** A different Approver approves or rejects the exact version; an approval writes the rate, in the same transaction. */
export async function decideRate(ctx: TenantContext, requestId: string, input: z.infer<typeof Decision>, idempotencyKey: string) {
  need(ctx, "decide_approval");
  const d = Decision.parse(input), key = IdempotencyKey.parse(idempotencyKey);
  return inTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "rate_decide", requestId, ...d }, async () => {
    const [req] = await tx.select().from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.id, requestId))).for("update");
    if (!req || req.subjectKind !== KIND) throw new AccessDenied(404, "Not found.");
    const r = req.payload as RateToRecord;
    requireEntity(ctx, r.entityId);
    if (req.requestedBy === ctx.userId) throw new RequestRefused(409, "MAKER_CANNOT_APPROVE", "You prepared this rate; another approver must decide it.");
    if (req.status !== "pending") throw new RequestRefused(409, "REQUEST_CLOSED", `This request is ${req.status}.`);
    if (req.payloadSha256 !== d.payloadSha256) throw new RequestRefused(409, "VERSION_MISMATCH", "The rate changed since you reviewed it. Review the current version.");
    if (d.decision === "approve") await refuseTaken(tx, ctx.orgId, r);
    const [dec] = await tx.insert(t.approvalDecisions).values({ orgId: ctx.orgId, requestId, decidedBy: ctx.userId, decision: d.decision, reason: d.reason, payloadSha256: d.payloadSha256 }).returning();
    await recordApprovalStatement(tx, ctx, req, dec);
    const status = d.decision === "approve" ? "approved" : "rejected";
    await tx.update(t.approvalRequests).set({ status, closedAt: stampNow() }).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.id, requestId)));
    if (status === "approved") await tx.insert(t.fxRates).values({ orgId: ctx.orgId, entityId: r.entityId, pair: r.pair, rate: r.rate, source: r.source, observedAt: new Date(r.observedAt) });
    await serverAudit(tx, ctx, `merchant_rate_${status}`, "fx_rate", req.subjectId, `${status === "approved" ? "Recorded" : "Rejected"} exchange rate ${rateText(r.pair, r.rate)} from ${r.observedAt} (${r.source}), decided by a second person: ${d.reason}`, { requestId, payloadSha256: d.payloadSha256 });
    return { status: 200, body: { requestId, status, pair: r.pair } };
  }));
}

/** B378: how many recorded rates Settings > Exchange rates lists, newest first. */
export const RATES_SHOWN = 500;

/** Settings, "Exchange rates": what is recorded (newest first), what waits for approval, and what the form may offer. */
export async function ratesView(ctx: TenantContext, opts: { all?: boolean } = {}) {
  need(ctx, "read");
  return inTx(ctx, async (tx) => {
    // B378: the entity scope is in the query as well as in row-level security (0053), so the newest RATES_SHOWN are
    // always the newest this member may see; `total` counts them all and Export CSV asks for every one
    const scope = ctx.entityScope;
    const visible = and(eq(t.fxRates.orgId, ctx.orgId), scope === null ? undefined
      : scope.length ? or(isNull(t.fxRates.entityId), inArray(t.fxRates.entityId, [...scope])) : isNull(t.fxRates.entityId));
    const q = tx.select().from(t.fxRates).where(visible).orderBy(desc(t.fxRates.observedAt), t.fxRates.pair, t.fxRates.source);
    const rows = opts.all ? await q : await q.limit(RATES_SHOWN);
    const total = opts.all || rows.length < RATES_SHOWN ? rows.length : Number((await tx.select({ n: sql<number>`count(*)::int` }).from(t.fxRates).where(visible))[0].n);
    const waiting = (await tx.select().from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, KIND), eq(t.approvalRequests.status, "pending"))).orderBy(desc(t.approvalRequests.createdAt)))
      .map((r) => ({ id: r.id, ...(r.payload as RateToRecord) })).filter((r) => inEntityScope(ctx, r.entityId));
    return {
      recorded: rows.map((r) => ({ pair: r.pair, rate: normRate(r.rate), source: r.source, observedAt: r.observedAt.toISOString(), entityId: r.entityId })), limit: RATES_SHOWN, total,
      waiting, symbols: await symbolsOf(tx), currencies: Object.keys(FIAT_DECIMALS), canPropose: can(ctx.role, "merchant_investigate"),
    };
  }, true);
}
