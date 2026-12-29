import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { exceptionType, queueRule } from "@/lib/clearline/merchant/close-cockpit";
import { tokenKey } from "@/lib/clearline/merchant/config";
import { ageTargetsOf, ledgerAmount, queueStatus, receiptOf, slaDays, transferOf, type QueueAmount } from "@/lib/clearline/merchant/exception-queue";
import { unknownFiat } from "@/lib/clearline/merchant/fiat-value";
import { fixAmountMinor, suggestFix, suggestionLabel } from "@/lib/clearline/merchant/suggest-fix";
import { FIAT_DECIMALS, fmtFiat, type FiatCurrency } from "@/lib/clearline/merchant";
import { ledgerFacts, withOwnDue } from "@/lib/clearline/merchant/invoices-view";
import { senderNames } from "@/lib/clearline/merchant/workbench";
import { openRows } from "./crypto/fields";
import * as t from "./db/schema";
import { duplicateOrders } from "./duplicate-payments";
import { exceptionsView } from "./merchant-ui";
import { inEntityScope, withTenant, type TenantContext } from "./tenant";

type Ledger = Parameters<typeof unknownFiat>[0] & Parameters<typeof ledgerAmount>[0];

/**
 * v4 M3b (mockup 05-exceptions): every exception, closed ones included, with its queue status, the amount still to
 * explain and the engine's suggested resolution. Read-only and RLS-scoped, entity scope on every row. The open rows,
 * the review list and the owners come from exceptionsView, so both read models agree on what is open.
 */
export async function exceptionQueue(ctx: TenantContext) {
  const view = await exceptionsView(ctx); // refuses a role that may not read
  const extra = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const o = ctx.orgId, e = t.reconExceptions, r = t.matchRecords;
    const rows = (await tx.select({ e, ruleId: r.ruleId, ledger: r.ledger, invoiceEntity: t.invoices.entityId, ownerName: t.users.name }).from(e)
      .leftJoin(r, and(eq(r.orgId, e.orgId), eq(r.orderId, e.orderId)))
      .leftJoin(t.invoices, and(eq(t.invoices.orgId, e.orgId), eq(t.invoices.orderId, e.orderId)))
      .leftJoin(t.users, eq(t.users.id, e.ownerUserId)).where(eq(e.orgId, o))).filter((x) => inEntityScope(ctx, x.e.entityId));
    const writtenOff = new Set((await tx.select({ orderId: t.writeoffProposals.orderId }).from(t.writeoffProposals)
      .where(and(eq(t.writeoffProposals.orgId, o), eq(t.writeoffProposals.status, "approved")))).map((w) => w.orderId));
    const hashes = [...new Set(rows.map((x) => receiptOf(x.e.id)?.txHash ?? (x.e.orderId ? undefined : transferOf(x.e.id)?.txHash)).filter((h): h is string => !!h))];
    const xfers = hashes.length ? await openRows(tx, o, "chain_transfers", await tx.select().from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, o), inArray(t.chainTransfers.txHash, hashes)))) : [];
    // the symbol comes from the issuer-contract list, never from what a token calls itself (a counterfeit can say USDT)
    const symbol = new Map((await tx.select({ network: t.tokenConfig.network, contract: t.tokenConfig.contract, symbol: t.tokenConfig.symbol }).from(t.tokenConfig)).map((k) => [tokenKey(k.network, k.contract), k.symbol]));
    const orders = [...new Set(rows.map((x) => x.e.orderId).filter((id): id is string => !!id))];
    const dup = await duplicateOrders(tx, o, orders.length ? await tx.select().from(r).where(and(eq(r.orgId, o), inArray(r.orderId, orders))) : []);
    // v4 M2 (B108): each entity's age targets, from its policy
    const targets = new Map((await tx.select({ entityId: t.merchantPolicy.entityId, ageTargetUnderpaymentDays: t.merchantPolicy.ageTargetUnderpaymentDays,
      ageTargetUnidentifiedDays: t.merchantPolicy.ageTargetUnidentifiedDays, ageTargetOtherDays: t.merchantPolicy.ageTargetOtherDays })
      .from(t.merchantPolicy).where(eq(t.merchantPolicy.orgId, o))).filter((p) => inEntityScope(ctx, p.entityId)).map((p) => [p.entityId, ageTargetsOf(p)]));
    // B213 (mockup 05 "Lumen Retail · INV-20481"): the invoice's customer, read exactly as the Invoices screen reads it
    // (B127 the accounting system's contact first, B131 the orders file's sealed customer opened at read), entity scope kept.
    // Screen only: the CSV and /v1 map their own fields and do not carry it (B127).
    const invs = orders.length ? (await openRows(tx, o, "invoices", await tx.select().from(t.invoices).where(and(eq(t.invoices.orgId, o), inArray(t.invoices.orderId, orders))))).filter((i) => inEntityScope(ctx, i.entityId)) : [];
    // B216 (mockup 05, as the workbench's Counterparty, B206): a receipt's sender is named after the customer it already
    // paid, read only from closed matches in the same entity; a sender seen paying two customers stays unnamed
    const closedRecs = xfers.length ? await tx.select({ orderId: r.orderId, chain: r.chain }).from(r).where(and(eq(r.orgId, o), inArray(r.decision, ["matched", "matched_with_difference"]))) : [];
    const paidInv = closedRecs.length ? (await openRows(tx, o, "invoices", await tx.select().from(t.invoices)
      .where(and(eq(t.invoices.orgId, o), inArray(t.invoices.orderId, closedRecs.map((c) => c.orderId)))))).filter((i) => inEntityScope(ctx, i.entityId)) : [];
    const facts = ledgerFacts(invs.length || paidInv.length ? await openRows(tx, o, "ledger_invoices", (await tx.select().from(t.ledgerInvoices).where(eq(t.ledgerInvoices.orgId, o))).filter((l) => inEntityScope(ctx, l.entityId))) : []);
    const customerOf = (i: (typeof invs)[number]) => withOwnDue(facts(i.entityId, i.orderId), i.dueOn, i.customer).customer;
    const customer = new Map(invs.map((i) => [i.orderId, customerOf(i)]));
    const paidBy = new Map(paidInv.map((i) => [i.orderId, i]));
    const senderName = senderNames(closedRecs.flatMap((c) => {
      const i = paidBy.get(c.orderId);
      return i ? ((c.chain as { transfers?: { network: string; from: string }[] } | null)?.transfers ?? []).map((x) => ({ entityId: i.entityId, network: x.network, from: x.from, customer: customerOf(i) })) : [];
    }));
    return { rows, writtenOff, xfers, symbol, dup, targets, customer, senderName };
  });
  const open = new Map(view.exceptions.map((x) => [x.id, x]));
  const exceptions = extra.rows.map(({ e, ruleId, ledger, invoiceEntity, ownerName }) => {
    const v = open.get(e.id), l = ledger as Ledger;
    const type = exceptionType({ id: e.id, orderId: e.orderId, ruleId: queueRule(e, ruleId), ownerRole: e.ownerRole, duplicate: !!e.orderId && extra.dup.has(e.orderId) });
    const at = receiptOf(e.id), tr = at || e.orderId ? null : transferOf(e.id);
    // B294 (mockup 05 "Sender not on file · Tron"): a transfer-level exception (a look-alike sender's dust, a payment to
    // an address no order was given) names its stored transfer; its network comes from that row, so exactly one must match
    const trs = tr ? extra.xfers.filter((y) => y.txHash === tr.txHash && y.logIndex === tr.logIndex) : [];
    const x = at ? extra.xfers.find((y) => y.network === at.network && y.txHash === at.txHash && y.logIndex === at.logIndex) : trs.length === 1 ? trs[0] : undefined;
    const tokenAmount: QueueAmount = x ? { kind: "token", base: x.amountBaseUnits.toString(), decimals: x.decimals, symbol: extra.symbol.get(tokenKey(x.network, x.tokenContract)) ?? "unknown token" } : null;
    const amount: QueueAmount = at ? tokenAmount : ledgerAmount(l, unknownFiat(l).open);
    const fixMinor = fixAmountMinor(type, l, unknownFiat(l).open), cur = l?.invoice.currency ?? "";
    const fix = suggestFix({ type, amountMinor: fixMinor, currency: cur }).options.find((f) => f.recommended);
    // B293: "Hold 1,056.17 SGD as customer credit", from the exact minor units the fix would book; a positive amount only
    const fixText = fixMinor !== null && fixMinor > 0n && cur in FIAT_DECIMALS ? `${fmtFiat(fixMinor, cur as FiatCurrency).slice(cur.length + 1)} ${cur}` : null;
    const entityId = invoiceEntity ?? e.entityId;
    return {
      // B215 (mockup 05 "0x5c1d…a903 · Base"): who sent a receipt no invoice claims, read from the stored transfer (opened
      // from its sealed copy); null when that transfer is not on file, never guessed. Screen only, like the customer (B213).
      sender: x?.fromAddress ?? null, senderCustomer: x ? extra.senderName({ entityId: x.entityId ?? e.entityId, network: x.network, from: x.fromAddress }) : null,
      // B294: the transfer a transfer-level exception names, and its amount (the Exceptions CSV carries it since B296; /v1 keeps its fields)
      seen: tr && x ? { network: x.network, txHash: x.txHash, logIndex: x.logIndex, amount: tokenAmount } : null,
      id: e.id, orderId: e.orderId, entityId, type, amount, receipt: at, customer: (e.orderId && extra.customer.get(e.orderId)) || null,
      targetDays: slaDays(type, (entityId ? extra.targets.get(entityId) : undefined) ?? undefined),
      ownerRole: e.ownerRole, ownerUserId: e.ownerUserId, ownerName: e.ownerUserId ? v?.ownerName ?? ownerName ?? "A former member" : null,
      openedAt: e.openedAt.toISOString(), closedAt: e.closedAt?.toISOString() ?? null, reason: e.reason, nextStep: e.nextStep,
      queueStatus: queueStatus({ status: e.status, noteCount: v?.noteCount ?? 0, evidenceCount: v?.evidenceCount ?? 0, pendingResolution: !!v?.pendingResolutionVersion, writtenOff: !!e.orderId && extra.writtenOff.has(e.orderId) }),
      pendingResolutionVersion: v?.pendingResolutionVersion ?? null, evidenceCount: v?.evidenceCount ?? 0, noteCount: v?.noteCount ?? 0, rail: v?.rail ?? null,
      suggestion: fix ? { label: suggestionLabel(fix, fixText), sentence: fix.sentence } : null,
    };
  }).sort((a, b) => a.openedAt.localeCompare(b.openedAt) || a.id.localeCompare(b.id));
  return { exceptions, needsReview: view.needsReview, owners: view.owners, ageTargets: [...extra.targets.values()] };
}
