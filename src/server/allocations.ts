import "server-only";
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  MANUAL_RULE, SPLIT_RULE, checkAllocations, explainAllocations, invoicePaidState, paymentRemainder, suggestSplit, toleranceBand,
  type AllocationRuleId, type OpenInvoice, type TolerancePolicy,
} from "@/lib/clearline/merchant/allocations";
import { fmtFiat, fmtToken } from "@/lib/clearline/merchant/amounts";
import { FIAT_DECIMALS } from "@/lib/clearline/merchant/config";
import type { FiatCurrency } from "@/lib/clearline/merchant/types";
import { parseReceiptId, receiptValue, explainValue, STATED, type ReceiptRate, type ReceiptRef } from "@/lib/clearline/merchant/receipt";
import { receivedBySymbol, recordedValueOf } from "@/lib/clearline/merchant/received-amount";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { can, type Permission } from "./authz";
import { Decision, IdempotencyKey, canonical, idempotent, serverAudit } from "./control";
import { RequestRefused } from "./errors";
import { openRows } from "./crypto/fields";
import { recordApprovalStatement } from "./integrity/approval-statement";
import { stampNow } from "./live-clock";
import { dataModeOf } from "./mapping-templates";
import { normRate } from "./merchant-store";
import { allocationCounts, closedTransfers, explainedReceipts, invoiceCurrencies, listedToken, receiptExceptionId, receiptRules } from "./receipts";
import { writeReceiptJournals } from "./receipt-journals";
import { queueWebhooks } from "./webhooks";
import { AccessDenied, requireEntity, withTenant, type TenantContext } from "./tenant";

/**
 * Split payments (feat/split-payments, drizzle/0103). One provider payment can pay several invoices and several payments
 * can pay one invoice. Nothing is allocated automatically: the split search (M4.split.sum) only SUGGESTS a set; a maker
 * (Payment Operations or Finance) saves a draft set and submits it; a DIFFERENT Approver approves or rejects it, with a
 * reason, through the existing maker-checker (approval_requests kind 'merchant_allocation', subject = the payment ID).
 * v4 P3 (0123): a "payment" may also be a receipt, a final transfer to the company's own wallet that no provider record
 * claims (receipts.ts). Its value is its token amount at a recorded rate, or at one the maker states with its source.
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
  /** Receipts only: the rate the maker used and where it is from. Left out: the workspace's recorded rate is used. */
  rate: z.object({
    currency: z.string().trim().length(3),
    rate: z.string().trim().regex(/^(?=.*[1-9])\d{1,9}(\.\d{1,10})?$/, "Enter the rate as a plain number, for example 0.9998."),
    source: z.string().trim().min(3, "Say where the rate is from.").max(150),
  }).strict().optional(),
}).strict();

interface PaymentFacts {
  paymentId: string; entityId: string; anchorOrderId: string | null; amountMinor: bigint; currency: FiatCurrency; at: string; statusClaim: string;
  receipt?: ReceiptRef & {
    symbol: string; decimals: number; baseUnits: bigint; toAddress: string; currencies: FiatCurrency[];
    /** The rate it is valued at; null until one is recorded or stated (amountMinor is then 0). */
    rate: ReceiptRate | null; rateNote: string | null;
    /** Why it cannot be allocated now (not final, claimed by a provider record, used by a closed match). */
    blocked: string | null;
  };
}

/**
 * A receipt's facts, from the chain alone. Its rate: the maker's (`stated`), else the one its live allocation was made
 * at, else a recorded one for the currency asked for (or the first of the entity's invoice currencies that has one).
 */
async function receiptFacts(tx: Tx, ctx: TenantContext, ref: ReceiptRef, paymentId: string, o: ReceiptOptions): Promise<PaymentFacts> {
  const org = ctx.orgId;
  const found = await openRows(tx, org, "chain_transfers", await tx.select().from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, org), eq(t.chainTransfers.network, ref.network),
    eq(t.chainTransfers.txHash, ref.txHash), eq(t.chainTransfers.logIndex, ref.logIndex), sql`${t.chainTransfers.source} <> 'provider_export'`)));
  const x = found.find((r) => r.finalised) ?? found[0];
  const token = x ? listedToken(await tx.select().from(t.tokenConfig), x) : undefined;
  if (!x || !token) throw new AccessDenied(404, "Not found.");
  const rules = await receiptRules(tx, org);
  const named = rules.ordersAt(x), anchorOrderId = named.length === 1 ? named[0] : null;
  const [inv] = anchorOrderId ? await tx.select({ entityId: t.invoices.entityId }).from(t.invoices).where(and(eq(t.invoices.orgId, org), eq(t.invoices.orderId, anchorOrderId))) : [];
  const entityId = inv?.entityId ?? x.entityId;
  if (!entityId) throw new AccessDenied(404, "Not found.");
  requireEntity(ctx, entityId);
  const at = x.blockTime.toISOString(), baseUnits = BigInt(x.amountBaseUnits);
  const [used] = await tx.select({ n: sql<number>`1` }).from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, org), eq(t.chainTransfers.txHash, ref.txHash), eq(t.chainTransfers.logIndex, ref.logIndex),
    sql`(${t.chainTransfers.txHash}, ${t.chainTransfers.logIndex}) in ${closedTransfers(org)}`)).limit(1);
  const blocked = !x.finalised ? "The chain does not show this transfer as final, so it cannot be matched now."
    : used ? "A closed match already uses this transfer, so it cannot pay another invoice."
    : !rules.unclaimed(x) ? "A provider record claims this transfer. Match that provider payment instead." : null;

  const currencies = ((await invoiceCurrencies(tx, org, [entityId])).get(entityId) ?? []).filter(isFiat);
  let rate: ReceiptRate | null = null, rateNote: string | null = null;
  if (o.stated) {
    if (!isFiat(o.stated.currency)) throw new RequestRefused(422, "RATE_CURRENCY", `${o.stated.currency} is not a supported currency.`);
    rate = { currency: o.stated.currency, rate: normRate(o.stated.rate), source: `${STATED}${o.stated.source}`, at };
  } else if (!o.fresh) {
    const rows = await allocRows(tx, ctx, and(eq(t.paymentAllocations.providerPaymentId, paymentId), inArray(t.paymentAllocations.status, ["draft", "awaiting_approval", "approved"])));
    const r = rows.find((y) => y.status !== "approved") ?? rows[0];
    if (r?.valueRate && isFiat(r.currency)) rate = { currency: r.currency, rate: normRate(r.valueRate), source: r.valueRateSource!, at: r.valueRateAt!.toISOString() };
  }
  const wanted = o.currency && isFiat(o.currency) ? [o.currency] : currencies;
  if (!rate) {
    const [line] = receivedBySymbol([{ symbol: token.symbol, amountBaseUnits: baseUnits, decimals: x.decimals, timestamp: at }]);
    const rates = (await tx.select().from(t.fxRates).where(eq(t.fxRates.orgId, org))).filter((r) => r.entityId === null || r.entityId === entityId)
      .map((r) => ({ pair: r.pair, rate: normRate(r.rate), source: r.source, timestamp: r.observedAt.toISOString() }));
    for (const c of wanted) {
      const v = recordedValueOf(line, rates, c);
      if (v.status === "rated") { rate = { currency: c, rate: v.rate, source: v.source, at: v.rateAt }; rateNote = null; break; }
      rateNote ??= v.reason;
    }
  }
  const currency = rate?.currency ?? wanted[0] ?? "USD";
  return {
    paymentId, entityId, anchorOrderId, currency, at, statusClaim: "", amountMinor: rate ? receiptValue(baseUnits, x.decimals, rate) : 0n,
    receipt: { ...ref, symbol: token.symbol, decimals: x.decimals, baseUnits, toAddress: x.toAddress, currencies, rate, rateNote, blocked },
  };
}
interface ReceiptOptions { currency?: string; stated?: { currency: string; rate: string; source: string }; /** A new draft: never keep an earlier draft's rate. */ fresh?: boolean }

async function paymentFacts(tx: Tx, ctx: TenantContext, paymentId: string, o: ReceiptOptions = {}): Promise<PaymentFacts> {
  const ref = parseReceiptId(paymentId);
  if (ref) return receiptFacts(tx, ctx, ref, paymentId, o);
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

/** A receipt is drafted, submitted and approved only while the chain and the provider's records still allow it. */
function requireOpenReceipt(p: PaymentFacts) {
  if (p.receipt?.blocked) throw new RequestRefused(409, "RECEIPT_BLOCKED", p.receipt.blocked);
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
  const approved = await allocRows(tx, ctx, and(eq(t.paymentAllocations.entityId, entityId), eq(t.paymentAllocations.status, "approved"), allocationCounts(ctx.orgId)));
  const others = new Map<string, bigint>();
  for (const a of approved) if (a.providerPaymentId !== excludePayment) others.set(a.orderId, (others.get(a.orderId) ?? 0n) + a.amountMinor);
  return { invs: invs.filter((i) => i.amountMinor !== null) as (typeof invs[number] & { amountMinor: bigint })[], others };
}

/** How a payment is named in a sentence: the provider's own ID, or a receipt's amount and transaction. */
const nameOf = (p: PaymentFacts) => (p.receipt ? `of ${fmtToken(p.receipt.baseUnits, p.receipt.decimals, p.receipt.symbol)} on ${p.receipt.network} (transaction ${p.receipt.txHash})` : p.paymentId);
function explain(p: PaymentFacts, ruleId: AllocationRuleId, allocations: { orderId: string; amountMinor: bigint }[], band: bigint): string {
  const base = explainAllocations({ paymentId: nameOf(p), paymentAmountMinor: p.amountMinor, currency: p.currency, ruleId, allocations, bandMinor: band });
  const r = p.receipt;
  return r?.rate ? `${base} ${explainValue(r.baseUnits, r.decimals, r.symbol, r.rate)} No provider record claims this transfer.` : base;
}

function binding(p: PaymentFacts, rows: Row[], band: bigint) {
  const allocations = rows.map((r) => ({ orderId: r.orderId, amountMinor: r.amountMinor }));
  const ruleId = (rows.every((r) => r.ruleId === SPLIT_RULE) ? SPLIT_RULE : MANUAL_RULE) as AllocationRuleId;
  return {
    paymentId: p.paymentId, entityId: p.entityId, currency: p.currency, paymentAmountMinor: p.amountMinor.toString(), ruleId,
    allocations: allocations.map((a) => ({ orderId: a.orderId, amountMinor: a.amountMinor.toString() })),
    allocationIds: rows.map((r) => r.id),
    explanation: explain(p, ruleId, allocations, band),
    ...(p.receipt?.rate ? { receipt: { network: p.receipt.network, txHash: p.receipt.txHash, logIndex: p.receipt.logIndex, token: p.receipt.symbol, baseUnits: p.receipt.baseUnits.toString(), ...p.receipt.rate } } : {}),
    // listMerchantApprovals shows amountMinor/currency and orderId
    amountMinor: allocations.reduce((s, a) => s + a.amountMinor, 0n).toString(), orderId: allocations[0]?.orderId ?? null,
  };
}

const view = (r: Row, cur: FiatCurrency) => ({
  id: r.id, paymentId: r.providerPaymentId, orderId: r.orderId, amountMinor: r.amountMinor.toString(), amount: money(r.amountMinor, cur), ruleId: r.ruleId, status: r.status,
  createdBy: r.createdBy, approvedBy: r.approvedBy, decisionReason: r.decisionReason, createdAt: r.createdAt.toISOString(), approvedAt: r.approvedAt?.toISOString() ?? null,
});

/** The currency of an invoice, when it exists: a receipt is valued in the currency of the invoices it is matched to. */
async function currencyOf(tx: Tx, ctx: TenantContext, orderId: string | undefined): Promise<string | undefined> {
  if (!orderId) return undefined;
  const [i] = await tx.select({ c: t.invoices.currency }).from(t.invoices).where(and(eq(t.invoices.orgId, ctx.orgId), eq(t.invoices.orderId, orderId)));
  return i?.c;
}

/** The payment page: invoices it covers (approved), the draft or pending set, the split suggestion and the remainder. */
export async function paymentAllocations(ctx: TenantContext, paymentId: string, wantedInvoices: string[] = []) {
  require(ctx, "read");
  return tenantRead(ctx, async (tx) => {
    const p = await paymentFacts(tx, ctx, paymentId, { currency: await currencyOf(tx, ctx, wantedInvoices[0]) });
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
    const outcome = approved.length || open.length || (p.receipt && (!p.receipt.rate || p.receipt.blocked)) ? null : suggestSplit({ paymentId, amountMinor: p.amountMinor, currency: p.currency, at: p.at, anchorOrderId: p.anchorOrderId }, openInvoices, policy);
    const remainder = paymentRemainder(p.amountMinor, p.currency, approved.map((r) => r.amountMinor), policy);
    const [pending] = await tx.select().from(t.approvalRequests).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, KIND), eq(t.approvalRequests.subjectId, paymentId), eq(t.approvalRequests.status, "pending")));
    const label = (await dataModeOf(tx, ctx.orgId)).label;
    return {
      label,
      payment: { paymentId, entityId: p.entityId, anchorOrderId: p.anchorOrderId, currency: p.currency, amountMinor: p.amountMinor.toString(), amount: money(p.amountMinor, p.currency), statusClaim: p.statusClaim },
      receipt: p.receipt ? { ...p.receipt, baseUnits: p.receipt.baseUnits.toString(), amount: fmtToken(p.receipt.baseUnits, p.receipt.decimals, p.receipt.symbol), at: p.at,
        rate: p.receipt.rate ? { ...p.receipt.rate, stated: p.receipt.rate.source.startsWith(STATED), source: p.receipt.rate.source.replace(STATED, "") } : null } : null,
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
    const rows = await allocRows(tx, ctx, and(eq(t.paymentAllocations.orderId, orderId), allocationCounts(ctx.orgId)));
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

/** What two people approved on each invoice, for /v1/matches (B123): the same paid state as the invoice page. */
export interface ApprovedAllocationState {
  status: "paid" | "part_paid" | "over_allocated"; paidMinor: string; remainingMinor: string; paymentIds: string[]; approvedAt: Date; ruleId: string;
  transfers: { network: string; txHash: string; logIndex: number }[];
}
export async function approvedAllocationStates(tx: Tx, ctx: TenantContext, invs: readonly { orderId: string; entityId: string; amountMinor: bigint | null; currency: string | null }[]): Promise<Map<string, ApprovedAllocationState>> {
  const out = new Map<string, ApprovedAllocationState>();
  const priced = invs.filter((i) => i.amountMinor !== null && isFiat(i.currency));
  if (!priced.length) return out;
  const rows = await allocRows(tx, ctx, and(inArray(t.paymentAllocations.orderId, priced.map((i) => i.orderId)), eq(t.paymentAllocations.status, "approved"), allocationCounts(ctx.orgId)));
  const policies = new Map<string, TolerancePolicy | null>();
  for (const inv of priced) {
    const mine = rows.filter((r) => r.orderId === inv.orderId);
    if (!mine.length) continue;
    if (!policies.has(inv.entityId)) policies.set(inv.entityId, await policyOf(tx, ctx, inv.entityId).catch(() => null));
    const policy = policies.get(inv.entityId);
    if (!policy) continue;
    const s = invoicePaidState(inv.amountMinor!, inv.currency as FiatCurrency, mine.map((r) => r.amountMinor), policy);
    if (s.status === "open") continue;
    out.set(inv.orderId, {
      status: s.status, paidMinor: s.paidMinor.toString(), remainingMinor: s.remainingMinor.toString(), paymentIds: [...new Set(mine.map((r) => r.providerPaymentId))],
      approvedAt: new Date(Math.max(...mine.map((r) => (r.approvedAt ?? r.createdAt).getTime()))), ruleId: mine.some((r) => r.ruleId === MANUAL_RULE) ? MANUAL_RULE : SPLIT_RULE,
      transfers: mine.flatMap((r) => (r.receiptNetwork && r.receiptTxHash && r.receiptLogIndex !== null ? [{ network: r.receiptNetwork, txHash: r.receiptTxHash, logIndex: r.receiptLogIndex }] : [])),
    });
  }
  return out;
}

/** Invoices that only people matched (approved allocations, no run record), by invoice id after `after`: /v1/matches lists them too. */
export async function allocationOnlyInvoices(tx: Tx, ctx: TenantContext, o: { after: string | null; limit: number; entityId?: string; orderId?: string }) {
  const i = t.invoices, a = t.paymentAllocations, id = sql`${i.orderId} collate "C"`;
  return tx.select({ orderId: i.orderId, entityId: i.entityId, amountMinor: i.amountMinor, currency: i.currency }).from(i)
    .where(and(eq(i.orgId, ctx.orgId), o.entityId ? eq(i.entityId, o.entityId) : undefined, o.orderId !== undefined ? eq(i.orderId, o.orderId) : undefined, o.after ? sql`${id} > ${o.after}` : undefined,
      sql`not exists (select 1 from match_records m where m.org_id = ${i.orgId} and m.order_id = ${i.orderId})`,
      sql`exists (select 1 from payment_allocations where ${a.orgId} = ${i.orgId} and ${a.orderId} = ${i.orderId} and ${a.status} = 'approved' and ${allocationCounts(ctx.orgId)})`))
    .orderBy(asc(id)).limit(o.limit);
}

/** Replace the payment's draft set (add, remove or change allocations). Supersedes a pending request for it. */
export async function saveAllocationDraft(ctx: TenantContext, paymentId: string, input: z.input<typeof AllocationDraft>, idempotencyKey: string) {
  require(ctx, "merchant_investigate");
  const d = AllocationDraft.parse(input);
  const key = IdempotencyKey.parse(idempotencyKey);
  return tenantTx(ctx, (tx) => idempotent(tx, ctx, key, { op: "allocation_draft", paymentId, ...d }, async () => {
    const wants = await currencyOf(tx, ctx, d.allocations[0]?.orderId);
    const p = await paymentFacts(tx, ctx, paymentId, { fresh: true, currency: wants, ...(d.rate ? { stated: d.rate } : {}) });
    if (d.rate && !p.receipt) throw new RequestRefused(422, "RATE_NOT_USED", "This payment's value comes from the provider's record, so no rate is needed.");
    if (d.allocations.length) requireOpenReceipt(p);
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
    if (allocations.length && p.receipt && !p.receipt.rate) throw new RequestRefused(422, "RATE_NEEDED", `${p.receipt.rateNote ?? "No rate is recorded for this payment."} State the rate you use and where it is from. One ${p.receipt.symbol} is never assumed to be worth one dollar.`);
    const problems = checkAllocations({ ...p, paymentId: nameOf(p) }, allocations, byId, others, policy);
    if (problems.length) throw new RequestRefused(422, problems[0].code, problems.map((x) => x.message).join(" "));
    const now = stampNow();
    const prior = await allocRows(tx, ctx, and(eq(t.paymentAllocations.providerPaymentId, paymentId), inArray(t.paymentAllocations.status, ["draft", "awaiting_approval"])));
    if (prior.length) await tx.update(t.paymentAllocations).set({ status: "removed", updatedAt: now }).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), inArray(t.paymentAllocations.id, prior.map((r) => r.id))));
    await tx.update(t.approvalRequests).set({ status: "superseded", closedAt: now }).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.subjectKind, KIND), eq(t.approvalRequests.subjectId, paymentId), eq(t.approvalRequests.status, "pending")));
    const band = toleranceBand(p.amountMinor, policy);
    const explanation = explain(p, d.ruleId, allocations, band);
    const inserted = allocations.length ? await tx.insert(t.paymentAllocations).values(allocations.map((a) => ({
      orgId: ctx.orgId, entityId: p.entityId, providerPaymentId: paymentId, orderId: a.orderId, amountMinor: a.amountMinor, currency: p.currency,
      ruleId: d.ruleId, explanation, createdBy: ctx.userId, createdAt: now, updatedAt: now,
      ...(p.receipt?.rate ? { receiptNetwork: p.receipt.network, receiptTxHash: p.receipt.txHash, receiptLogIndex: p.receipt.logIndex, valueRate: p.receipt.rate.rate, valueRateSource: p.receipt.rate.source, valueRateAt: new Date(p.receipt.rate.at) } : {}),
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
    requireOpenReceipt(p);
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

/**
 * The approval of a receipt's match is also the answer to its "unidentified receipt" exception: closed when the match
 * covers the whole payment, open (again) when a newer match leaves part of it unexplained. Runs keep it that way.
 */
async function settleReceiptException(tx: Tx, ctx: TenantContext, r: ReceiptRef, requestId: string, now: Date) {
  const id = receiptExceptionId(r), where = and(eq(t.reconExceptions.orgId, ctx.orgId), eq(t.reconExceptions.id, id));
  const [e] = await tx.select({ status: t.reconExceptions.status }).from(t.reconExceptions).where(where).for("update");
  if (!e) return;
  const explained = (await explainedReceipts(tx, ctx.orgId)).has(id);
  if (explained === (e.status === "resolved")) return;
  await tx.update(t.reconExceptions).set(explained ? { status: "resolved", closedAt: now } : { status: "open", closedAt: null }).where(where);
  await serverAudit(tx, ctx, explained ? "merchant_exception_closed_by_match" : "merchant_exception_reopened_by_match", "exception", id,
    explained ? `Closed ${id}: the payment is matched in full, approved by a second person.` : `Reopened ${id}: the newly approved match leaves part of the payment unexplained.`, { requestId, before: e.status, after: explained ? "resolved" : "open" });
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
      requireOpenReceipt(p);
      // re-check against what other payments have approved since the request was made
      const { invs, others } = await entityInvoices(tx, ctx, p.entityId, p.currency, p.paymentId);
      const problems = checkAllocations(p, rows.map((r) => ({ orderId: r.orderId, amountMinor: r.amountMinor })), new Map(invs.map((i) => [i.orderId, i])), others, policy);
      if (problems.length) throw new RequestRefused(422, problems[0].code, problems.map((x) => x.message).join(" "));
    }
    const [dec] = await tx.insert(t.approvalDecisions).values({ orgId: ctx.orgId, requestId, decidedBy: ctx.userId, decision: d.decision, reason: d.reason, payloadSha256: d.payloadSha256 }).returning();
    await recordApprovalStatement(tx, ctx, req, dec);
    const status = d.decision === "approve" ? "approved" : "rejected";
    const now = stampNow();
    let entry = "";
    await tx.update(t.approvalRequests).set({ status, closedAt: now }).where(and(eq(t.approvalRequests.orgId, ctx.orgId), eq(t.approvalRequests.id, requestId)));
    if (status === "approved") {
      const old = await allocRows(tx, ctx, and(eq(t.paymentAllocations.providerPaymentId, p.paymentId), eq(t.paymentAllocations.status, "approved")));
      if (old.length) await tx.update(t.paymentAllocations).set({ status: "removed" }).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), inArray(t.paymentAllocations.id, old.map((r) => r.id))));
      await tx.update(t.paymentAllocations).set({ status: "approved", approvedBy: ctx.userId, approvedAt: now, decisionReason: d.reason })
        .where(and(eq(t.paymentAllocations.orgId, ctx.orgId), eq(t.paymentAllocations.approvalRequestId, requestId)));
      // v4 M5 (B123): a match two people approved is sent like a run's match; /v1/matches shows it as approved_allocations
      await queueWebhooks(tx, (wants) => wants("payment.matched") ? [...new Set(rows.map((r) => r.orderId))].map((orderId) => ({ type: "payment.matched" as const, record: orderId, entity: p.entityId, status: "approved_allocation" })) : []);
      if (p.receipt) {
        await settleReceiptException(tx, ctx, p.receipt, requestId, now);
        const j = await writeReceiptJournals(tx, ctx.orgId, p.entityId, p.receipt);
        entry = j.lockedMonths.length ? ` No journal entry was proposed: ${j.lockedMonths[0]} is closed.` : j.ids.length ? ` Journal entry ${j.ids[0]} proposed, pending sign-off; nothing posted.`
          : " No journal entry was proposed: the match is not in the company's own currency.";
      }
    } else {
      await tx.update(t.paymentAllocations).set({ status: "rejected", decisionReason: d.reason }).where(and(eq(t.paymentAllocations.orgId, ctx.orgId), eq(t.paymentAllocations.approvalRequestId, requestId)));
    }
    const pl = req.payload as { explanation?: string };
    await serverAudit(tx, ctx, status === "approved" ? "merchant_allocation_approved" : "merchant_allocation_rejected", "payment", p.paymentId,
      `${status === "approved" ? "Approved" : "Rejected"} allocation of payment ${p.paymentId} v${req.version} by a second person: ${d.reason}. ${pl.explanation ?? ""}`.trim() + entry, { requestId, payloadSha256: d.payloadSha256 });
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
