import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { toFiatMinor } from "@/lib/clearline/merchant/amounts";
import { FIAT_DECIMALS, tokenKey } from "@/lib/clearline/merchant/config";
import type { FiatCurrency } from "@/lib/clearline/merchant/types";
import { fullyAllocated, invoiceSourceKind, openAmount, policiesFromWire, senderNames, suggestMatches, type WbInvoice, type WbPayment, type WbPolicyWire } from "@/lib/clearline/merchant/workbench";
import { ledgerFacts, withOwnDue } from "@/lib/clearline/merchant/invoices-view";
import { can } from "./authz";
import { receivedBySymbol, recordedValueOf } from "@/lib/clearline/merchant/received-amount";
import { receiptId } from "@/lib/clearline/merchant/receipt";
import { openRows } from "./crypto/fields";
import * as t from "./db/schema";
import { normRate } from "./merchant-store";
import { partsOf } from "./merchant-ui";
import { allocationCounts, closedTransfers, invoiceCurrencies, listedToken, receiptRules } from "./receipts";
import { AccessDenied, inEntityScope, withTenant, type TenantContext } from "./tenant";

/**
 * v4 M3b: what the Reconciliation workbench shows. Read-only, one RLS-scoped transaction, entity scope on every row.
 * Unmatched payments = stored chain transfers into the company that no closed match (matched, or matched with a
 * difference) uses and no approved allocation uses up. Chain facts only: a transfer that is merely a provider's claim
 * (source provider_export) is not a payment. A final transfer no provider record claims can be matched too (receipts.ts).
 * Open invoices = invoices whose match is not closed, with what approved allocations leave open. Suggestions are ranked by workbench.ts and never close anything.
 */
const CLOSED = ["matched", "matched_with_difference"];
const isFiat = (c: string | null): c is FiatCurrency => !!c && c in FIAT_DECIMALS;

export async function reconciliationWorkbench(ctx: TenantContext) {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const o = ctx.orgId;
    const [ents, pols, tokens, allocs, exceptions, rates] = [
      await tx.select().from(t.merchantEntities).where(eq(t.merchantEntities.orgId, o)).orderBy(asc(t.merchantEntities.id)),
      await tx.select().from(t.merchantPolicy).where(eq(t.merchantPolicy.orgId, o)),
      await tx.select().from(t.tokenConfig),
      await tx.select().from(t.paymentAllocations).where(and(eq(t.paymentAllocations.orgId, o), inArray(t.paymentAllocations.status, ["draft", "awaiting_approval", "approved"]), allocationCounts(o))),
      await tx.select({ id: t.reconExceptions.id, orderId: t.reconExceptions.orderId }).from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, o), sql`${t.reconExceptions.status} <> 'resolved'`)),
      await tx.select().from(t.fxRates).where(eq(t.fxRates.orgId, o)),
    ];
    const wire: WbPolicyWire = Object.fromEntries(pols.map((p) => [p.entityId, { bps: p.toleranceBps, absMinor: p.toleranceAbsMinor.toString(), combine: p.toleranceCombine as "larger" | "smaller" }]));
    const policies = policiesFromWire(wire);

    // open invoices: status open, no closed match, not yet paid by approved allocations
    const invRows = (await tx.select({ i: t.invoices, decision: t.matchRecords.decision }).from(t.invoices)
      .leftJoin(t.matchRecords, and(eq(t.matchRecords.orgId, t.invoices.orgId), eq(t.matchRecords.orderId, t.invoices.orderId)))
      .where(and(eq(t.invoices.orgId, o), eq(t.invoices.status, "open"), sql`coalesce(${t.matchRecords.decision}, '') not in ('matched', 'matched_with_difference')`))
      .orderBy(asc(t.invoices.issuedAt), asc(t.invoices.orderId))).filter((r) => inEntityScope(ctx, r.i.entityId));
    // B205: customer and due date exactly as the Invoices screen reads them (B127, B131): the sealed customer is opened, the
    // accounting system's invoice wins, entity scope kept
    const openedInv = await openRows(tx, o, "invoices", invRows.map((r) => r.i));
    invRows.forEach((r, n) => { r.i = openedInv[n]; });
    const facts = ledgerFacts(await openRows(tx, o, "ledger_invoices", (await tx.select().from(t.ledgerInvoices).where(eq(t.ledgerInvoices.orgId, o))).filter((l) => inEntityScope(ctx, l.entityId))));

    // transfers no closed match uses
    const xfers = (await openRows(tx, o, "chain_transfers", await tx.select().from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, o), sql`${t.chainTransfers.source} <> 'provider_export'`,
      sql`(${t.chainTransfers.txHash}, ${t.chainTransfers.logIndex}) not in ${closedTransfers(o)}`))));

    // the addresses issued for orders, and the order each one names
    const rules = await receiptRules(tx, o);
    const networkOf = new Map([...rules.links, ...rules.quotes].map((q) => [q.orderId, q.network]));

    // which provider record a transfer belongs to, from the order's own stored match (never by amount)
    const orders = [...new Set(xfers.flatMap(rules.ordersAt))];
    const recs = orders.length ? await tx.select().from(t.matchRecords).where(and(eq(t.matchRecords.orgId, o), inArray(t.matchRecords.orderId, orders))) : [];
    const claim = new Map<string, { paymentId: string; creditedMinor: string | null }>();
    for (const r of recs) {
      if (CLOSED.includes(r.decision)) continue;
      const p = partsOf(r);
      // one record and one transfer is the only pairing that needs no guess
      if (p.provider.records.length === 1 && p.chain.transfers.length === 1) {
        const x = p.chain.transfers[0], rec = p.provider.records[0];
        claim.set(`${x.txHash}|${x.logIndex}`, { paymentId: rec.providerPaymentId, creditedMinor: rec.creditedMinor ?? null });
      }
    }
    const invoiceOf = new Map((await tx.select({ orderId: t.invoices.orderId, currency: t.invoices.currency, entityId: t.invoices.entityId }).from(t.invoices).where(eq(t.invoices.orgId, o))).map((i) => [i.orderId, i]));
    const approvedBy = (f: (a: typeof allocs[number]) => boolean) => allocs.filter((a) => a.status === "approved" && f(a)).map((a) => a.amountMinor);

    const currencies = await invoiceCurrencies(tx, o, ents.map((e) => e.id));
    const fx = rates.map((r) => ({ entityId: r.entityId, pair: r.pair, rate: normRate(r.rate), source: r.source, timestamp: r.observedAt.toISOString() }));

    // B206: who a sender is, from the customers it already paid in closed matches (same entity, never by amount)
    const closedRecs = (await tx.select({ orderId: t.matchRecords.orderId, chain: t.matchRecords.chain }).from(t.matchRecords)
      .where(and(eq(t.matchRecords.orgId, o), inArray(t.matchRecords.decision, CLOSED))));
    const paidInv = closedRecs.length ? (await openRows(tx, o, "invoices", await tx.select().from(t.invoices)
      .where(and(eq(t.invoices.orgId, o), inArray(t.invoices.orderId, closedRecs.map((r) => r.orderId)))))).filter((i) => inEntityScope(ctx, i.entityId)) : [];
    const paidBy = new Map(paidInv.map((i) => [i.orderId, i]));
    const nameOf = senderNames(closedRecs.flatMap((r) => {
      const i = paidBy.get(r.orderId);
      if (!i) return [];
      const customer = withOwnDue(facts(i.entityId, i.orderId), i.dueOn, i.customer).customer;
      return ((r.chain as { transfers?: { network: string; from: string }[] }).transfers ?? []).map((x) => ({ entityId: i.entityId, network: x.network, from: x.from, customer }));
    }));

    const payments: WbPayment[] = xfers.flatMap((x) => {
      const named = rules.ordersAt(x);
      const orderId = named.length === 1 ? named[0] : null;
      const inv = orderId ? invoiceOf.get(orderId) : undefined;
      const entityId = inv?.entityId ?? x.entityId;
      // money the company itself moved out (a refund or a sweep) is not a payment waiting for an invoice
      if (!inEntityScope(ctx, entityId) || rules.sentByUs(x)) return [];
      const c = claim.get(`${x.txHash}|${x.logIndex}`);
      const tok = tokens.find((k) => tokenKey(k.network, k.contract) === tokenKey(x.network, x.tokenContract));
      const base = { key: `${x.network}|${x.txHash}|${x.logIndex}`, network: x.network, txHash: x.txHash, at: x.blockTime.toISOString() };
      // v4 P3: a final transfer of a listed token that no provider record claims is matched on its own, at a recorded rate
      const receipt = !c && !!listedToken(tokens, x) && !!tok && x.finalised && !!entityId && rules.unclaimed(x);
      const paymentId = c?.paymentId ?? (receipt ? receiptId(x) : null);
      let credited = c?.creditedMinor && BigInt(c.creditedMinor) > 0n ? BigInt(c.creditedMinor) : null;
      let cur = inv?.currency ?? null;
      const mine = paymentId ? allocs.filter((a) => a.providerPaymentId === paymentId) : [];
      if (receipt) {
        const [line] = receivedBySymbol([{ symbol: tok.symbol, amountBaseUnits: x.amountBaseUnits, decimals: x.decimals, timestamp: base.at }]);
        const used = mine.find((a) => a.valueRate !== null); // a proposal keeps the rate it was made at
        const own = fx.filter((r) => r.entityId === null || r.entityId === entityId);
        const valued = (currencies.get(entityId) ?? []).filter(isFiat).map((k) => ({ k, v: recordedValueOf(line, own, k) })).find((y) => y.v.status === "rated");
        if (used && isFiat(used.currency)) { cur = used.currency; credited = toFiatMinor(BigInt(x.amountBaseUnits), x.decimals, normRate(used.valueRate!), used.currency); }
        else if (valued?.v.status === "rated") { cur = valued.k; credited = valued.v.minor; }
      }
      const policy = entityId ? policies[entityId] : undefined;
      if (credited !== null && isFiat(cur) && policy && fullyAllocated(credited, cur, mine.filter((a) => a.status === "approved").map((a) => a.amountMinor), policy)) return [];
      const proposal = mine.find((a) => a.status !== "approved")?.status ?? null;
      const ex = exceptions.find((e) => e.id === `EX-UR-${x.network}-${x.txHash}-${x.logIndex}`) ?? (orderId ? exceptions.find((e) => e.orderId === orderId) : undefined);
      return [{
        ...base, entityId, from: x.fromAddress, counterparty: nameOf({ entityId, network: x.network, from: x.fromAddress }),
        symbol: tok?.symbol ?? "Unlisted token", decimals: x.decimals, baseUnits: x.amountBaseUnits.toString(), finalised: x.finalised,
        claimOrderId: orderId, paymentId, receipt, creditedMinor: credited?.toString() ?? null, currency: credited !== null ? cur : null,
        exceptionId: ex?.id ?? null, proposal: proposal as WbPayment["proposal"],
      }];
    }).sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));

    // B208: where each open invoice was read from (the upload that brought it in) and when
    const upIds = [...new Set(invRows.flatMap((r) => (r.i.uploadId ? [r.i.uploadId] : [])))];
    const ups = new Map((upIds.length ? await tx.select({ id: t.uploads.id, fileType: t.uploads.fileType, originalName: t.uploads.originalName, at: t.uploads.createdAt })
      .from(t.uploads).where(and(eq(t.uploads.orgId, o), inArray(t.uploads.id, upIds))) : []).map((u) => [u.id, u]));
    const sourceOf = (id: string | null) => {
      const u = id ? ups.get(id) : undefined, kind = u ? invoiceSourceKind(u) : null;
      return u && kind ? { kind, at: u.at.toISOString() } : null;
    };
    const invoices: WbInvoice[] = invRows.flatMap(({ i }) => {
      const policy = policies[i.entityId];
      const paid = approvedBy((a) => a.orderId === i.orderId);
      const open = i.amountMinor !== null && isFiat(i.currency) && policy ? openAmount(i.amountMinor, i.currency, paid, policy) : i.amountMinor;
      if (i.amountMinor !== null && open === null) return [];
      return [{ orderId: i.orderId, entityId: i.entityId, currency: i.currency, issuedAt: i.issuedAt.toISOString(), network: networkOf.get(i.orderId) ?? null, openMinor: open?.toString() ?? null, amountMinor: i.amountMinor?.toString() ?? null, ...withOwnDue(facts(i.entityId, i.orderId), i.dueOn, i.customer), source: sourceOf(i.uploadId), paidParts: paid.length }];
    });
    return { payments, invoices, suggestions: suggestMatches(payments, invoices, policies), policies: wire, entities: ents.filter((e) => inEntityScope(ctx, e.id)).map((e) => ({ id: e.id, name: e.name, currency: e.functionalCurrency, utcOffsetMinutes: e.utcOffsetMinutes })), canPropose: can(ctx.role, "merchant_investigate") };
  }, { read: true });
}
