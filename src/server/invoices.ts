import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { FIAT_DECIMALS } from "@/lib/clearline/merchant/config";
import { invoiceState, ledgerFacts, withOwnDue, type InvoiceRow } from "@/lib/clearline/merchant/invoices-view";
import type { FiatCurrency } from "@/lib/clearline/merchant/types";
import { policiesFromWire } from "@/lib/clearline/merchant/workbench";
import { can } from "./authz";
import * as t from "./db/schema";
import { openRows } from "./crypto/fields";
import { allocationCounts } from "./receipts";
import { AccessDenied, inEntityScope, withTenant, type TenantContext } from "./tenant";

const isFiat = (c: string): c is FiatCurrency => c in FIAT_DECIMALS;

/**
 * v4 M3b: every imported invoice with its status (invoices-view.ts), newest first. Read-only, one RLS-scoped
 * transaction, entity scope on every row.
 */
export async function invoicesList(ctx: TenantContext): Promise<InvoiceRow[]> {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const o = ctx.orgId;
    const rows = (await tx.select({ i: t.invoices, decision: t.matchRecords.decision }).from(t.invoices)
      .leftJoin(t.matchRecords, and(eq(t.matchRecords.orgId, t.invoices.orgId), eq(t.matchRecords.orderId, t.invoices.orderId)))
      .where(eq(t.invoices.orgId, o)).orderBy(desc(t.invoices.issuedAt), desc(t.invoices.orderId))).filter((r) => inEntityScope(ctx, r.i.entityId));
    // B131: the customer an orders file names is sealed at rest; open it (a copy that disagrees with its plaintext is refused)
    const opened = await openRows(tx, o, "invoices", rows.map((r) => r.i));
    rows.forEach((r, n) => { r.i = opened[n]; });
    const pols = await tx.select().from(t.merchantPolicy).where(eq(t.merchantPolicy.orgId, o));
    const policies = policiesFromWire(Object.fromEntries(pols.map((p) => [p.entityId, { bps: p.toleranceBps, absMinor: p.toleranceAbsMinor.toString(), combine: p.toleranceCombine as "larger" | "smaller" }])));
    const tokens = await tx.select().from(t.tokenConfig);
    const quotes = await tx.select({ orderId: t.merchantQuotes.orderId, network: t.merchantQuotes.network }).from(t.merchantQuotes).where(eq(t.merchantQuotes.orgId, o));
    const links = await tx.select({ orderId: t.paymentLinks.orderId, network: t.paymentLinks.network }).from(t.paymentLinks).where(eq(t.paymentLinks.orgId, o));
    const networkOf = new Map([...links, ...quotes].map((q) => [q.orderId, q.network]));
    const approved = new Map<string, bigint[]>();
    for (const a of await tx.select({ orderId: t.paymentAllocations.orderId, amount: t.paymentAllocations.amountMinor }).from(t.paymentAllocations)
      .where(and(eq(t.paymentAllocations.orgId, o), eq(t.paymentAllocations.status, "approved"), allocationCounts(o)))) approved.set(a.orderId, [...(approved.get(a.orderId) ?? []), a.amount]);
    const exceptionOf = new Map((await tx.select({ id: t.reconExceptions.id, orderId: t.reconExceptions.orderId }).from(t.reconExceptions)
      .where(and(eq(t.reconExceptions.orgId, o), sql`${t.reconExceptions.status} <> 'resolved'`))).map((e) => [e.orderId, e.id]));
    // B127: customer and due date from the same invoice in the accounting system, entity scope kept
    const ledger = await openRows(tx, o, "ledger_invoices", (await tx.select().from(t.ledgerInvoices).where(eq(t.ledgerInvoices.orgId, o))).filter((l) => inEntityScope(ctx, l.entityId)));
    const facts = ledgerFacts(ledger);
    return rows.map(({ i, decision }) => {
      const s = invoiceState({ stored: i.status, decision, amountMinor: i.amountMinor, currency: isFiat(i.currency) ? i.currency : null, approvedMinor: approved.get(i.orderId) ?? [], policy: policies[i.entityId] ?? null });
      const tok = i.priceNetwork && i.priceTokenContract ? tokens.find((k) => k.network === i.priceNetwork && k.contract === i.priceTokenContract) : undefined;
      return {
        orderId: i.orderId, entityId: i.entityId, issuedAt: i.issuedAt.toISOString(), currency: i.currency, amountMinor: i.amountMinor?.toString() ?? null,
        token: tok && i.priceTokenAmount !== null ? { base: i.priceTokenAmount.toString(), decimals: tok.decimals, symbol: tok.symbol, network: tok.network } : null,
        openMinor: s.openMinor?.toString() ?? null, state: s.state, hasPayment: decision !== null, exceptionId: exceptionOf.get(i.orderId) ?? null, network: networkOf.get(i.orderId) ?? i.priceNetwork ?? null,
        ...withOwnDue(facts(i.entityId, i.orderId), i.dueOn, i.customer),
      };
    });
  }, { read: true });
}
