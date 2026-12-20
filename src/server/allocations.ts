import "server-only";
import { createHash } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  MANUAL_RULE, SPLIT_RULE, checkAllocations, explainAllocations, invoicePaidState, paymentRemainder, suggestSplit, toleranceBand,
  type AllocationRuleId, type OpenInvoice, type TolerancePolicy,
} from "@/lib/clearline/merchant/allocations";
import { fmtFiat } from "@/lib/clearline/merchant/amounts";
import { FIAT_DECIMALS } from "@/lib/clearline/merchant/config";
import type { FiatCurrency } from "@/lib/clearline/merchant/types";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { can, type Permission } from "./authz";
import { Decision, IdempotencyKey, canonical, idempotent, serverAudit } from "./control";
import { RequestRefused } from "./errors";
import { recordApprovalStatement } from "./integrity/approval-statement";
import { stampNow } from "./live-clock";
import { dataModeOf } from "./mapping-templates";
import { AccessDenied, requireEntity, withTenant, type TenantContext } from "./tenant";

/**
 * Split payments (feat/split-payments, drizzle/0103). One provider payment can pay several invoices and several payments
 * can pay one invoice. Nothing is allocated automatically: the split search (M4.split.sum) only SUGGESTS a set; a maker
 * (Payment Operations or Finance) saves a draft set and submits it; a DIFFERENT Approver approves or rejects it, with a
 * reason, through the existing maker-checker (approval_requests kind 'merchant_allocation', subject = the payment ID).
 * Approving a newer set for a payment replaces (status 'removed') its previously approved set. Amounts are integer minor
 * units of the invoice currency (strings at the boundary); nothing here moves or holds money.
 */

const KIND = "merchant_allocation";
const tenantTx = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn);
const tenantRead = <T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>) => withTenant({ userId: ctx.userId, orgId: ctx.orgId }, fn, { read: true });
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
function require(ctx: TenantContext, p: Permission) {
  if (!can(ctx.role, p)) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
}
const isFiat = (c: string | null | undefined): c is FiatCurrency => !!c && c in FIAT_DECIMALS;
const money = (minor: bigint, cur: FiatCurrency) => fmtFiat(minor, cur);
/** "1,250.50" or "1250.5" → minor units, exactly; never a float. */
export function parseMinor(text: string, cur: FiatCurrency): bigint {
  const dp = FIAT_DECIMALS[cur];
  const s = text.trim().replace(/,/g, "");
  const m = /^(\d{1,15})(?:\.(\d+))?$/.exec(s);
  if (!m || (m[2] && m[2].length > dp)) throw new RequestRefused(422, "INVALID_AMOUNT", `"${text}" is not an amount in ${cur} (up to ${dp} decimals).`);
  return BigInt(m[1] + (m[2] ?? "").padEnd(dp, "0"));
}

export const AllocationDraft = z.object({
  allocations: z.array(z.object({
    orderId: z.string().trim().min(1).max(200),
    /** A decimal amount in the invoice currency ("1250.00"); converted to minor units exactly. */
    amount: z.string().trim().min(1).max(32),
  }).strict()).max(50),
  /** M4.split.sum when the maker kept the engine's suggestion unchanged; otherwise M4.split.manual. */
  ruleId: z.enum([SPLIT_RULE, MANUAL_RULE]).default(MANUAL_RULE),
}).strict();

interface PaymentFacts {
  paymentId: string; entityId: string; anchorOrderId: string | null; amountMinor: bigint; currency: FiatCurrency; at: string; statusClaim: string;
}

async function paymentFacts(tx: Tx, ctx: TenantContext, paymentId: string): Promise<PaymentFacts> {
  const [rec] = await tx.select().from(t.providerPaymentRecords).where(and(eq(t.providerPaymentRecords.orgId, ctx.orgId), eq(t.providerPaymentRecords.providerPaymentId, paymentId)));
  if (!rec) throw new AccessDenied(404, "Not found.");
  let anchor: { orderId: string; at: Date | null } | undefined;
  if (rec.quoteId) [anchor] = await tx.select({ orderId: t.merchantQuotes.orderId, at: t.merchantQuotes.createdAt }).from(t.merchantQuotes).where(and(eq(t.merchantQuotes.orgId, ctx.orgId), eq(t.merchantQuotes.quoteId, rec.quoteId)));
  if (!anchor && rec.linkId) [anchor] = await tx.select({ orderId: t.paymentLinks.orderId, at: t.paymentLinks.createdAt }).from(t.paymentLinks).where(and(eq(t.paymentLinks.orgId, ctx.orgId), eq(t.paymentLinks.linkId, rec.linkId)));
  if (!anchor) throw new AccessDenied(404, "Not found.");
  const [inv] = await tx.select({ entityId: t.invoices.entityId, issuedAt: t.invoices.issuedAt }).from(t.invoices).where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.orderId, anchor.orderId)));
  if (!inv) throw new AccessDenied(404, "Not found.");
  requireEntity(ctx, inv.entityId);
  const cur = rec.creditedCurrency;
  if (rec.creditedMinor === null || rec.creditedMinor <= 0n || !isFiat(cur)) {
    throw new RequestRefused(422, "PAYMENT_AMOUNT_UNKNOWN", `Payment ${paymentId} has no credited amount in a supported currency in the provider's file, so it cannot be allocated.`);
  }
  return { paymentId, entityId: inv.entityId, anchorOrderId: anchor.orderId, amountMinor: rec.creditedMinor, currency: cur, at: (anchor.at ?? inv.issuedAt).toISOString(), statusClaim: rec.statusClaim };
}

async function policyOf(tx: Tx, ctx: TenantContext, entityId: string): Promise<TolerancePolicy> {
  const [p] = await tx.select().from(t.merchantPolicy).where(and(eq(t.merchantPolicy.orgId, ctx.orgId), eq(t.merchantPolicy.entityId, entityId)));
  if (!p) throw new RequestRefused(409, "NO_POLICY", "This entity has no matching policy yet.");
  return { tolerancePct: p.toleranceBps, toleranceAbsMinor: p.toleranceAbsMinor, toleranceCombine: p.toleranceCombine as "larger" | "smaller" };
}

/**
 * The entity's tolerance band on an amount (W3 part 2: the cost waterfall's ± band), or null when the entity has no
 * matching policy yet (the waterfall then claims no band). Read-only; entity scope enforced.
 */
export async function entityToleranceMinor(ctx: TenantContext, entityId: string, amountMinor: bigint): Promise<bigint | null> {
  requireEntity(ctx, entityId);
  return tenantRead(ctx, async (tx) => {
    const [p] = await tx.select().from(t.merchantPolicy).where(and(eq(t.merchantPolicy.orgId, ctx.orgId), eq(t.merchantPolicy.entityId, entityId)));
    return p ? toleranceBand(amountMinor < 0n ? -amountMinor : amountMinor, { tolerancePct: p.toleranceBps, toleranceAbsMinor: p.toleranceAbsMinor, toleranceCombine: p.toleranceCombine as "larger" | "smaller" }) : null;
  });
}

type Row = typeof t.paymentAllocations.$inferSelect;
const allocRows = (tx: Tx, ctx: TenantContext, where: ReturnType<typeof and>) =>
  tx.select().from(t.paymentAllocations).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), where)).orderBy(asc(t.paymentAllocations.createdAt), asc(t.paymentAllocations.orderId));

/** Fiat-priced invoices of the entity in this currency, with what other payments' APPROVED allocations already cover. */
async function entityInvoices(tx: Tx, ctx: TenantContext, entityId: string, cur: FiatCurrency, excludePayment: string) {
  const invs = await tx.select({ orderId: t.invoices.orderId, amountMinor: t.invoices.amountMinor, currency: t.invoices.currency, status: t.invoices.status, issuedAt: t.invoices.issuedAt })
    .from(t.invoices).where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.entityId, entityId), eq(t.invoices.currency, cur))).orderBy(asc(t.invoices.issuedAt), asc(t.invoices.orderId));
  const approved = await allocRows(tx, ctx, and(eq(t.paymentAllocations.entityId, entityId), eq(t.paymentAllocations.status, "approved")));
  const others = new Map<string, bigint>();
  for (const a of approved) if (a.providerPaymentId !== excludePayment) others.set(a.orderId, (others.get(a.orderId) ?? 0n) + a.amountMinor);
  return { invs: invs.filter((i) => i.amountMinor !== null) as (typeof invs[number] & { amountMinor: bigint })[], others };
}

function binding(p: PaymentFacts, rows: Row[], band: bigint) {
  const allocations = rows.map((r) => ({ orderId: r.orderId, amountMinor: r.amountMinor }));
  const ruleId = (rows.every((r) => r.ruleId === SPLIT_RULE) ? SPLIT_RULE : MANUAL_RULE) as AllocationRuleId;
  return {
    paymentId: p.paymentId, entityId: p.entityId, currency: p.currency, paymentAmountMinor: p.amountMinor.toString(), ruleId,
    allocations: allocations.map((a) => ({ orderId: a.orderId, amountMinor: a.amountMinor.toString() })),
    allocationIds: rows.map((r) => r.id),
    explanation: explainAllocations({ paymentId: p.paymentId, paymentAmountMinor: p.amountMinor, currency: p.currency, ruleId, allocations, bandMinor: band }),
    // listMerchantApprovals shows amountMinor/currency and orderId
    amountMinor: allocations.reduce((s, a) => s + a.amountMinor, 0n).toString(), orderId: allocations[0]?.orderId ?? null,
  };
}

const view = (r: Row, cur: FiatCurrency) => ({
  id: r.id, paymentId: r.providerPaymentId, orderId: r.orderId, amountMinor: r.amountMinor.toString(), amount: money(r.amountMinor, cur), ruleId: r.ruleId, status: r.status,
  createdBy: r.createdBy, approvedBy: r.approvedBy, decisionReason: r.decisionReason, createdAt: r.createdAt.toISOString(), approvedAt: r.approvedAt?.toISOString() ?? null,
});

/** The payment page: invoices it covers (approved), the draft or pending set, the split suggestion and the remainder. */
export async function paymentAllocations(ctx: TenantContext, paymentId: string) {
  require(ctx, "read");
  return tenantRead(ctx, async (tx) => {
    const p = await paymentFacts(tx, ctx, paymentId);
    const policy = await policyOf(tx, ctx, p.entityId);
    const rows = await allocRows(tx, ctx, eq(t.paymentAllocations.providerPaymentId, paymentId));
    const approved = rows.filter((r) => r.status === "approved");
    const open = rows.filter((r) => r.status === "draft" || r.status === "awaiting_approval");
    const { invs, others } = await entityInvoices(tx, ctx, p.entityId, p.currency, paymentId);
    const ownApproved = new Map(approved.map((r) => [r.orderId, r.amountMinor]));
    const openInvoices: OpenInvoice[] = invs.filter((i) => i.status !== "void").map((i) => ({
      orderId: i.orderId, currency: i.currency, issuedAt: i.issuedAt.toISOString(),
      remainingMinor: i.amountMinor - (others.get(i.orderId) ?? 0n) - (ownApproved.get(i.orderId) ?? 0n),
    }));
    const outcome = approved.length || open.length ? null : suggestSplit({ paymentId, amountMinor: p.amountMinor, currency: p.currency, at: p.at, anchorOrderId: p.anchorOrderId }, openInvoices, policy);
    const remainder = paymentRemainder(p.amountMinor, p.currency, approved.map((r) => r.amountMinor), policy);
    const [pending] = await tx.select().from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, KIND), eq(t.approvalRequests.subjectId, paymentId), eq(t.approvalRequests.status, "pending")));
    const label = (await dataModeOf(tx, ctx.orgId)).label;
    return {
      label,
      payment: { paymentId, entityId: p.entityId, anchorOrderId: p.anchorOrderId, currency: p.currency, amountMinor: p.amountMinor.toString(), amount: money(p.amountMinor, p.currency), statusClaim: p.statusClaim },
      approved: approved.map((r) => view(r, p.currency)),
      open: open.map((r) => view(r, p.currency)),
      explanation: approved.length ? binding(p, approved, remainder.bandMinor).explanation : null,
      remainder: { allocated: money(remainder.allocatedMinor, p.currency), remaining: money(remainder.remainingMinor, p.currency), tolerance: money(remainder.bandMinor, p.currency),
        difference: remainder.difference ? { type: remainder.difference.type, amount: money(remainder.difference.amountMinor, p.currency), reason: remainder.difference.reason } : null },
      pendingRequest: pending ? { id: pending.id, version: pending.version, payloadSha256: pending.payloadSha256, requestedBy: pending.requestedBy, mine: pending.requestedBy === ctx.userId } : null,
      suggestion: outcome?.kind === "suggestion" ? {
        ruleId: outcome.suggestion.ruleId, explanation: outcome.suggestion.explanation, candidatesSearched: outcome.suggestion.candidatesSearched,
        allocations: outcome.suggestion.allocations.map((a) => ({ orderId: a.orderId, amountMinor: a.amountMinor.toString(), amount: money(a.amountMinor, p.currency) })),
      } : null,
      suggestionNote: outcome && outcome.kind !== "suggestion" ? outcome.reason : null,
      invoices: openInvoices.map((i) => ({ orderId: i.orderId, issuedAt: i.issuedAt, open: money(i.remainingMinor, p.currency), openMinor: i.remainingMinor.toString() })),
      canEdit: can(ctx.role, "merchant_investigate"),
    };
  });
}

/** The invoice page: amount, paid (approved allocations), remaining, the typed remainder and which payments paid it. */
export async function invoiceAllocations(ctx: TenantContext, orderId: string) {
  require(ctx, "read");
  return tenantRead(ctx, async (tx) => {
    const [inv] = await tx.select().from(t.invoices).where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.orderId, orderId)));
    if (!inv) throw new AccessDenied(404, "Not found.");
    requireEntity(ctx, inv.entityId);
    const rows = await allocRows(tx, ctx, eq(t.paymentAllocations.orderId, orderId));
    const approved = rows.filter((r) => r.status === "approved");
    const pending = rows.filter((r) => r.status === "draft" || r.status === "awaiting_approval");
    // nothing allocated: the page shows nothing extra (and no policy is needed)
    if (inv.amountMinor === null || !isFiat(inv.currency) || (!approved.length && !pending.length)) return { orderId, priced: false as const, approved: [], pending: [], state: null };
    const cur = inv.currency;
    const s = invoicePaidState(inv.amountMinor, cur, approved.map((r) => r.amountMinor), await policyOf(tx, ctx, inv.entityId));
    return {
      orderId, priced: true as const,
      state: { amount: money(s.amountMinor, cur), paid: money(s.paidMinor, cur), remaining: money(s.remainingMinor, cur), tolerance: money(s.bandMinor, cur), status: s.status,
        paidMinor: s.paidMinor.toString(), remainingMinor: s.remainingMinor.toString(),
        difference: s.difference ? { type: s.difference.type, amount: money(s.difference.amountMinor, cur), reason: s.difference.reason } : null },
      approved: approved.map((r) => view(r, cur)),
      pending: pending.map((r) => view(r, cur)),
    };
  });
}

/** Replace the payment's draft set (add, remove or change allocations). Supersedes a pending request for it. */
export async function saveAllocationDraft(ctx: TenantContext, paymentId: string, input: z.input<typeof AllocationDraft>, idempotencyKey: string) {
  require(ctx, "merchant_investigate");
  const d = AllocationDraft.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "allocation_draft", paymentId, ...d }, async () => {
    const p = await paymentFacts(tx, ctx, paymentId);
    const policy = await policyOf(tx, ctx, p.entityId);
    const allocations = d.allocations.map((a) => ({ orderId: a.orderId, amountMinor: parseMinor(a.amount, p.currency) }));
    const { invs, others } = await entityInvoices(tx, ctx, p.entityId, p.currency, paymentId);
    const byId = new Map(invs.map((i) => [i.orderId, { amountMinor: i.amountMinor, currency: i.currency }]));
    for (const a of allocations) {
      if (!byId.has(a.orderId)) {
        const [other] = await tx.select({ currency: t.invoices.currency, entityId: t.invoices.entityId }).from(t.invoices).where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.orderId, a.orderId)));
        if (other && other.entityId === p.entityId) throw new RequestRefused(422, "CURRENCY_MISMATCH", `Invoice ${a.orderId} is in ${other.currency}; the payment is in ${p.currency}. Amounts are never converted.`);
        throw new RequestRefused(422, "UNKNOWN_INVOICE", `Invoice ${a.orderId} is not an invoice of this payment's entity.`);
      }
    }
    const problems = checkAllocations(p, allocations, byId, others, policy);
    if (problems.length) throw new RequestRefused(422, problems[0].code, problems.map((x) => x.message).join(" "));
    const now = stampNow();
    const prior = await allocRows(tx, ctx, and(eq(t.paymentAllocations.providerPaymentId, paymentId), inArray(t.paymentAllocations.status, ["draft", "awaiting_approval"])));
    if (prior.length) await tx.update(t.paymentAllocations).set({ status: "removed", updatedAt: now }).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), inArray(t.paymentAllocations.id, prior.map((r) => r.id))));
    await tx.update(t.approvalRequests).set({ status: "superseded", closedAt: now }).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, KIND), eq(t.approvalRequests.subjectId, paymentId), eq(t.approvalRequests.status, "pending")));
    const band = toleranceBand(p.amountMinor, policy);
    const explanation = explainAllocations({ paymentId, paymentAmountMinor: p.amountMinor, currency: p.currency, ruleId: d.ruleId, allocations, bandMinor: band });
    const inserted = allocations.length ? await tx.insert(t.paymentAllocations).values(allocations.map((a) => ({
      orgId: ctx.orgId, entityId: p.entityId, providerPaymentId: paymentId, orderId: a.orderId, amountMinor: a.amountMinor, currency: p.currency,
      ruleId: d.ruleId, explanation, createdBy: ctx.userId, createdAt: now, updatedAt: now,
    }))).returning() : [];
    await serverAudit(tx, ctx, "merchant_allocation_drafted", "payment", paymentId,
      allocations.length ? `Draft allocation of payment ${paymentId}: ${explanation}` : `Cleared the draft allocation of payment ${paymentId}.`, { ruleId: d.ruleId, allocationIds: inserted.map((r) => r.id) });
    return { status: 201, body: { paymentId, ruleId: d.ruleId, explanation: allocations.length ? explanation : null, allocations: inserted.map((r) => view(r, p.currency)) } };
  }));
}

/** Submit the payment's draft set for a second person's approval (existing maker-checker, kind merchant_allocation). */
export async function submitAllocations(ctx: TenantContext, paymentId: string, idempotencyKey: string) {
  require(ctx, "merchant_investigate");
  const key = IdempotencyKey.parse(idempotencyKey);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "allocation_submit", paymentId }, async () => {
    const p = await paymentFacts(tx, ctx, paymentId);
    const policy = await policyOf(tx, ctx, p.entityId);
    const drafts = await allocRows(tx, ctx, and(eq(t.paymentAllocations.providerPaymentId, paymentId), eq(t.paymentAllocations.status, "draft")));
    if (!drafts.length) throw new RequestRefused(409, "NO_DRAFT", "There is no draft allocation to submit. Save one first.");
    const prior = await tx.select().from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, KIND), eq(t.approvalRequests.subjectId, paymentId))).for("update");
    const version = prior.reduce((m, r) => Math.max(m, r.version), 0) + 1;
    const payload = { ...binding(p, drafts, toleranceBand(p.amountMinor, policy)), version };
    const payloadSha256 = sha256(canonical(payload));
    const [req] = await tx.insert(t.approvalRequests).values({ orgId: ctx.orgId, subjectKind: KIND, subjectId: paymentId, version, payload, payloadSha256, requestedBy: ctx.userId }).returning();
    await tx.update(t.paymentAllocations).set({ status: "awaiting_approval", approvalRequestId: req.id }).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), inArray(t.paymentAllocations.id, drafts.map((r) => r.id))));
    await serverAudit(tx, ctx, "merchant_allocation_requested", "payment", paymentId, `Allocation of payment ${paymentId} v${version} submitted for a second person's approval (sha256 ${payloadSha256.slice(0, 12)}…): ${payload.explanation}`, { requestId: req.id });
    return { status: 201, body: { requestId: req.id, paymentId, version, payloadSha256, payload } };
  }));
}

/** A different Approver approves or rejects the exact version (payloadSha256) of a payment's allocation set, with a reason. */
export async function decideAllocation(ctx: TenantContext, requestId: string, input: z.infer<typeof Decision>, idempotencyKey: string) {
  require(ctx, "decide_approval");
  const d = Decision.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  if (!z.uuid().safeParse(requestId).success) throw new AccessDenied(404, "Not found.");
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "allocation_decide", requestId, ...d }, async () => {
    const [req] = await tx.select().from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.id, requestId))).for("update");
    if (!req || req.subjectKind !== KIND) throw new AccessDenied(404, "Not found.");
    const p = await paymentFacts(tx, ctx, req.subjectId);
    if (req.requestedBy === ctx.userId) throw new RequestRefused(409, "MAKER_CANNOT_APPROVE", "You submitted this allocation; another approver must decide it.");
    if (req.status !== "pending") throw new RequestRefused(409, "REQUEST_CLOSED", `This request is ${req.status}.`);
    if (req.payloadSha256 !== d.payloadSha256) throw new RequestRefused(409, "VERSION_MISMATCH", "The allocation changed since you reviewed it. Review the current version.");
    const rows = await allocRows(tx, ctx, eq(t.paymentAllocations.approvalRequestId, requestId));
    if (rows.some((r) => r.createdBy === ctx.userId)) throw new RequestRefused(409, "MAKER_CANNOT_APPROVE", "You made part of this allocation; another approver must decide it.");
    const policy = await policyOf(tx, ctx, p.entityId);
    if (d.decision === "approve") {
      // re-check against what other payments have approved since the request was made
      const { invs, others } = await entityInvoices(tx, ctx, p.entityId, p.currency, p.paymentId);
      const problems = checkAllocations(p, rows.map((r) => ({ orderId: r.orderId, amountMinor: r.amountMinor })), new Map(invs.map((i) => [i.orderId, i])), others, policy);
      if (problems.length) throw new RequestRefused(422, problems[0].code, problems.map((x) => x.message).join(" "));
    }
    const [dec] = await tx.insert(t.approvalDecisions).values({ orgId: ctx.orgId, requestId, decidedBy: ctx.userId, decision: d.decision, reason: d.reason, payloadSha256: d.payloadSha256 }).returning();
    await recordApprovalStatement(tx, ctx, req, dec);
    const status = d.decision === "approve" ? "approved" : "rejected";
    const now = stampNow();
    await tx.update(t.approvalRequests).set({ status, closedAt: now }).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.id, requestId)));
    if (status === "approved") {
      const old = await allocRows(tx, ctx, and(eq(t.paymentAllocations.providerPaymentId, p.paymentId), eq(t.paymentAllocations.status, "approved")));
      if (old.length) await tx.update(t.paymentAllocations).set({ status: "removed" }).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), inArray(t.paymentAllocations.id, old.map((r) => r.id))));
      await tx.update(t.paymentAllocations).set({ status: "approved", approvedBy: ctx.userId, approvedAt: now, decisionReason: d.reason })
        .where(and(eq(t.paymentAllocations.orgId, ctx.orgId), eq(t.paymentAllocations.approvalRequestId, requestId)));
    } else {
      await tx.update(t.paymentAllocations).set({ status: "rejected", decisionReason: d.reason }).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), eq(t.paymentAllocations.approvalRequestId, requestId)));
    }
    const pl = req.payload as { explanation?: string };
    await serverAudit(tx, ctx, status === "approved" ? "merchant_allocation_approved" : "merchant_allocation_rejected", "payment", p.paymentId,
      `${status === "approved" ? "Approved" : "Rejected"} allocation of payment ${p.paymentId} v${req.version} by a second person: ${d.reason}. ${pl.explanation ?? ""}`.trim(), { requestId, payloadSha256: d.payloadSha256 });
    return { status: 200, body: { requestId, paymentId: p.paymentId, status } };
  }));
}

/** The entity of each allocation request's payment (for the approvals list's entity scope). */
export async function allocationRequestEntities(tx: Tx, ctx: TenantContext, paymentIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!paymentIds.length) return out;
  for (const r of await tx.selectDistinct({ id: t.paymentAllocations.providerPaymentId, entityId: t.paymentAllocations.entityId }).from(t.paymentAllocations)
    .where(and(eq(t.paymentAllocations.orgId, ctx.orgId), inArray(t.paymentAllocations.providerPaymentId, paymentIds)))) out.set(r.id, r.entityId);
  return out;
}
