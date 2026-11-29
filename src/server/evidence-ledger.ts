import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { ReconcileInput, ReconcileResult } from "@/lib/clearline/merchant";
import {
  CONSUMER_KINDS, EVIDENCE_KINDS, OUTSIDE_SCOPE_CONSUMER, evidenceNoun, settlementBatchLineKey, settlementPaymentLineKey, splitProblem,
  type ConsumerKind, type EvidenceKind, type EvidenceRefusal, type HeldConsumption,
} from "@/lib/clearline/merchant/evidence-use";
import { transferKey } from "@/lib/clearline/merchant/indexes";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { can } from "./authz";
import { IdempotencyKey, idempotent, serverAudit } from "./control";
import { RequestRefused } from "./errors";
import { loadReconcileInput, MissingEntity } from "./merchant-store";
import { AccessDenied, requireEntity, type TenantContext, withTenant } from "./tenant";
import { stampNow } from "./live-clock";

/**
 * v1/ledger-grade part 3: the server side of single-use evidence (src/lib/clearline/merchant/evidence-use.ts). Reads
 * the consumption ledger (evidence_consumptions, drizzle/0091) for a run, writes what the run consumes and releases,
 * audits every refused reuse, and records a person's exact split. The database refuses a double consumption and a split
 * that does not sum exactly on its own (guard and deferred constraint triggers); the engine checks the same before
 * writing, so a refusal is an exception in plain words rather than a failed run.
 */

const big = (v: string | number | bigint) => BigInt(v);

/** Every evidence key the input could consume (a superset of the run's claims; used to ask what other entities hold). */
export function evidenceKeysOf(input: ReconcileInput): { kinds: EvidenceKind[]; keys: string[] } {
  const kinds: EvidenceKind[] = [];
  const keys: string[] = [];
  const add = (k: EvidenceKind, key: string) => { kinds.push(k); keys.push(key); };
  for (const x of new Set(input.transfers.map(transferKey))) add("chain_transfer", x);
  for (const l of input.bankLines) add("bank_line", l.bankLineId);
  for (const x of new Set((input.settlementPaymentLines ?? []).map(settlementPaymentLineKey))) add("settlement_payment_line", x);
  for (const x of new Set(input.batchLines.map(settlementBatchLineKey))) add("settlement_batch_line", x);
  return { kinds, keys };
}

/**
 * The active ledger rows a run of this entity must respect: its own (whole rows a run wrote for a payment it re-decides,
 * or for one of its batches, may be released), and what other entities of the organisation hold of its evidence.
 */
export async function heldForRun(tx: Tx, orgId: string, entityId: string, input: ReconcileInput, keptOrders: ReadonlySet<string>): Promise<HeldConsumption[]> {
  const own = await tx.select().from(t.evidenceConsumptions)
    .where(and(eq(t.evidenceConsumptions.orgId, orgId), eq(t.evidenceConsumptions.entityId, entityId), isNull(t.evidenceConsumptions.releasedAt)));
  const out: HeldConsumption[] = own.map((r) => ({
    evidenceKind: r.evidenceKind, evidenceKey: r.evidenceKey, evidenceAmount: big(r.evidenceAmount), share: r.share, consumerKind: r.consumerKind, consumerId: r.consumerId, amount: big(r.amount),
    reDecided: r.share === "whole" && r.runId !== null && (r.consumerKind === "settlement_batch" || !keptOrders.has(r.consumerId)), ref: r.id,
  }));
  const { kinds, keys } = evidenceKeysOf(input);
  if (!keys.length) return out;
  const res = await tx.execute(sql`select * from evidence_held_elsewhere(${entityId}, ${sql.param(kinds)}::text[], ${sql.param(keys)}::text[])`);
  for (const r of res.rows as { evidence_kind: EvidenceKind; evidence_key: string; evidence_amount: string; share: "whole" | "part"; consumer_kind: ConsumerKind; consumer_id: string | null; amount: string }[])
    out.push({ evidenceKind: r.evidence_kind, evidenceKey: r.evidence_key, evidenceAmount: big(r.evidence_amount), share: r.share, consumerKind: r.consumer_kind,
      consumerId: r.consumer_id ?? OUTSIDE_SCOPE_CONSUMER, amount: big(r.amount), reDecided: false });
  return out;
}

/** Persist a run's evidence plan: release first (so the guard sees the evidence free), then record new consumptions. */
export async function writeEvidencePlan(tx: Tx, ctx: TenantContext, entityId: string, runId: string, result: ReconcileResult, keptOrders: ReadonlySet<string>) {
  const plan = result.evidence;
  const now = stampNow();
  const release = plan.release.map((h) => h.ref).filter((x): x is string => !!x);
  for (let i = 0; i < release.length; i += 1000)
    await tx.update(t.evidenceConsumptions).set({ releasedAt: now, releasedByRunId: runId })
      .where(and(eq(t.evidenceConsumptions.orgId, ctx.orgId), inArray(t.evidenceConsumptions.id, release.slice(i, i + 1000)), isNull(t.evidenceConsumptions.releasedAt)));
  const rows = plan.consume.filter((c) => c.consumer.kind !== "payment" || !keptOrders.has(c.consumer.id)).map((c) => ({
    orgId: ctx.orgId, entityId, evidenceKind: c.evidence.kind, evidenceKey: c.evidence.key, evidenceAmount: c.evidence.amount.toString(), share: "whole" as const,
    consumerKind: c.consumer.kind, consumerId: c.consumer.id, amount: (c.amount ?? c.evidence.amount).toString(), runId, createdAt: now,
  }));
  for (let i = 0; i < rows.length; i += 1000) await tx.insert(t.evidenceConsumptions).values(rows.slice(i, i + 1000));
  // every refused reuse is audited (the exception itself is written with the run's exceptions)
  const refused = plan.refusals.filter((r) => r.consumer.kind !== "payment" || !keptOrders.has(r.consumer.id));
  for (const r of refused.slice(0, 200)) await auditRefusal(tx, ctx, entityId, runId, r);
  if (refused.length > 200)
    await serverAudit(tx, ctx, "merchant_evidence_reuse_refused", "merchant_entity", entityId, `${refused.length - 200} more evidence reuse attempts refused in this run`, { runId, more: refused.length - 200 });
  return { consumed: rows.length, kept: plan.kept.length, released: release.length, refused: refused.length };
}

async function auditRefusal(tx: Tx, ctx: TenantContext, entityId: string, runId: string, r: EvidenceRefusal) {
  await serverAudit(tx, ctx, "merchant_evidence_reuse_refused", r.consumer.kind === "payment" ? "merchant_payment" : "settlement_batch", r.consumer.id === OUTSIDE_SCOPE_CONSUMER ? entityId : r.consumer.id,
    r.attention.reason, { runId, entityId, evidenceKind: r.evidence.kind, evidenceKey: r.evidence.key, consumerKind: r.consumer.kind, consumerId: r.consumer.id, reason: r.reason,
      heldBy: r.heldBy.map((h) => ({ kind: h.kind, id: h.id === OUTSIDE_SCOPE_CONSUMER ? null : h.id })), owner: r.attention.owner, nextStep: r.attention.nextStep });
}

// ---------------------------------------------------------------------------------------------
// A person's exact split
// ---------------------------------------------------------------------------------------------

export const SplitInput = z.object({
  evidenceKind: z.enum(EVIDENCE_KINDS as [EvidenceKind, ...EvidenceKind[]]),
  evidenceKey: z.string().min(1).max(400),
  parts: z.array(z.object({ consumerKind: z.enum(CONSUMER_KINDS as [ConsumerKind, ...ConsumerKind[]]), consumerId: z.string().min(1).max(200), amount: z.string().regex(/^\d{1,78}$/) }).strict()).min(2).max(50),
  reason: z.string().trim().min(5).max(500),
}).strict();

/** The evidence of this entity's input with that key, and its amount (minor units or base units). */
function evidenceAmountIn(input: ReconcileInput, kind: EvidenceKind, key: string): bigint | undefined {
  const abs = (x: bigint) => (x < 0n ? -x : x);
  if (kind === "chain_transfer") { const x = input.transfers.find((tr) => transferKey(tr) === key); return x && abs(x.amountBaseUnits); }
  if (kind === "bank_line") { const x = input.bankLines.find((l) => l.bankLineId === key); return x && abs(x.amountMinor); }
  if (kind === "settlement_payment_line") { const x = (input.settlementPaymentLines ?? []).find((l) => settlementPaymentLineKey(l) === key); return x && abs(x.grossMinor); }
  const x = input.batchLines.find((l) => settlementBatchLineKey(l) === key); return x && abs(x.amountMinor);
}

/**
 * Record an exact split of one piece of evidence across named payments (orders) or batches of the entity. The parts
 * must sum exactly to the evidence amount (checked here, and again by the database at commit). Evidence a run holds
 * whole for one of the named consumers is released for the split; evidence held by anyone else is refused.
 */
export async function recordEvidenceSplit(ctx: TenantContext, entityId: string, input: z.input<typeof SplitInput>, idempotencyKey: string) {
  if (!can(ctx.role, "merchant_reconcile")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  requireEntity(ctx, entityId);
  const v = SplitInput.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => idempotent(tx, ctx, key, { op: "merchant_evidence_split", entityId, ...v }, async () => {
    let data: ReconcileInput;
    try { data = await loadReconcileInput(tx, ctx.orgId, entityId); } catch (e) { if (e instanceof MissingEntity) throw new AccessDenied(404, "Not found."); throw e; }
    const amount = evidenceAmountIn(data, v.evidenceKind, v.evidenceKey);
    if (amount === undefined) throw new AccessDenied(404, "Not found.");
    const parts = v.parts.map((p) => ({ consumer: { kind: p.consumerKind, id: p.consumerId }, amount: BigInt(p.amount) }));
    const problem = splitProblem(amount, parts);
    if (problem) throw new RequestRefused(422, "EVIDENCE_SPLIT_NOT_EXACT", problem);
    const orders = new Set(data.invoices.map((i) => i.orderId));
    const batches = new Set(data.batches.map((b) => b.batchId));
    const unknown = parts.find((p) => !(p.consumer.kind === "payment" ? orders.has(p.consumer.id) : batches.has(p.consumer.id)));
    if (unknown) throw new RequestRefused(422, "EVIDENCE_SPLIT_UNKNOWN_CONSUMER", `${unknown.consumer.kind === "payment" ? "Order" : "Batch"} ${unknown.consumer.id} is not in this entity.`);
    const label = { kind: v.evidenceKind, label: v.evidenceKey };
    const named = (k: string, id: string) => parts.some((p) => p.consumer.kind === k && p.consumer.id === id);
    const active = await tx.select().from(t.evidenceConsumptions).where(and(eq(t.evidenceConsumptions.orgId, ctx.orgId), eq(t.evidenceConsumptions.evidenceKind, v.evidenceKind),
      eq(t.evidenceConsumptions.evidenceKey, v.evidenceKey), isNull(t.evidenceConsumptions.releasedAt)));
    const blocking = active.filter((r) => !(r.share === "whole" && r.runId !== null && r.entityId === entityId && named(r.consumerKind, r.consumerId)));
    if (blocking.length) throw new RequestRefused(409, "EVIDENCE_ALREADY_CONSUMED", `${evidenceNoun(label)} already settles ${blocking.map((r) => (r.consumerKind === "payment" ? r.consumerId : `batch ${r.consumerId}`)).join(", ")}.`);
    const now = stampNow();
    if (active.length) await tx.update(t.evidenceConsumptions).set({ releasedAt: now, releasedBy: ctx.userId })
      .where(and(eq(t.evidenceConsumptions.orgId, ctx.orgId), inArray(t.evidenceConsumptions.id, active.map((r) => r.id))));
    await tx.insert(t.evidenceConsumptions).values(parts.map((p) => ({
      orgId: ctx.orgId, entityId, evidenceKind: v.evidenceKind, evidenceKey: v.evidenceKey, evidenceAmount: amount.toString(), share: "part" as const,
      consumerKind: p.consumer.kind, consumerId: p.consumer.id, amount: p.amount.toString(), createdBy: ctx.userId, reason: v.reason, createdAt: now,
    })));
    const summary = `${evidenceNoun(label)} split between ${parts.map((p) => `${p.consumer.kind === "payment" ? p.consumer.id : `batch ${p.consumer.id}`} (${p.amount})`).join(", ")}`;
    await serverAudit(tx, ctx, "merchant_evidence_split_recorded", "merchant_entity", entityId, summary,
      { evidenceKind: v.evidenceKind, evidenceKey: v.evidenceKey, evidenceAmount: amount.toString(), parts: v.parts, reason: v.reason, released: active.length });
    return { status: 200, body: { entityId, evidenceKind: v.evidenceKind, evidenceKey: v.evidenceKey, evidenceAmount: amount.toString(), parts: v.parts, released: active.length } };
  }));
}
