import "server-only";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { FIAT_DECIMALS } from "@/lib/clearline/merchant/config";
import type { FiatCurrency } from "@/lib/clearline/merchant/types";
import { fullyAllocated, openAmount, policiesFromWire, suggestMatches, type WbInvoice, type WbPayment, type WbPolicyWire } from "@/lib/clearline/merchant/workbench";
import { can } from "./authz";
import { openRows } from "./crypto/fields";
import * as t from "./db/schema";
import { partsOf } from "./merchant-ui";
import { AccessDenied, inEntityScope, withTenant, type TenantContext } from "./tenant";

/**
 * v4 M3b: what the Reconciliation workbench shows. Read-only, one RLS-scoped transaction, entity scope on every row.
 * Unmatched payments = stored chain transfers into the company that no closed match (matched, or matched with a
 * difference) uses and no approved allocation uses up. Chain facts only: a transfer that is merely a provider's claim
 * (source provider_export) is not a payment. Open invoices = invoices whose match is not closed, with what approved
 * allocations leave open. Suggestions are ranked by workbench.ts and never close anything.
 */
const CLOSED = ["matched", "matched_with_difference"];
const isFiat = (c: string | null): c is FiatCurrency => !!c && c in FIAT_DECIMALS;

export async function reconciliationWorkbench(ctx: TenantContext) {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const o = ctx.orgId;
    const [ents, pols, tokens, wallets, allocs, exceptions] = [
      await tx.select().from(t.merchantEntities).where(eq(t.merchantEntities.orgId, o)).orderBy(asc(t.merchantEntities.id)),
      await tx.select().from(t.merchantPolicy).where(eq(t.merchantPolicy.orgId, o)),
      await tx.select().from(t.tokenConfig),
      await tx.select({ address: t.entityWallets.address }).from(t.entityWallets).where(eq(t.entityWallets.orgId, o)),
      await tx.select().from(t.paymentAllocations).where(and(eq(t.paymentAllocations.orgId, o), inArray(t.paymentAllocations.status, ["draft", "awaiting_approval", "approved"]))),
      await tx.select({ id: t.reconExceptions.id, orderId: t.reconExceptions.orderId }).from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, o), sql`${t.reconExceptions.status} <> 'resolved'`)),
    ];
    const wire: WbPolicyWire = Object.fromEntries(pols.map((p) => [p.entityId, { bps: p.toleranceBps, absMinor: p.toleranceAbsMinor.toString(), combine: p.toleranceCombine as "larger" | "smaller" }]));
    const policies = policiesFromWire(wire);

    // open invoices: status open, no closed match, not yet paid by approved allocations
    const invRows = (await tx.select({ i: t.invoices, decision: t.matchRecords.decision }).from(t.invoices)
      .leftJoin(t.matchRecords, and(eq(t.matchRecords.orgId, t.invoices.orgId), eq(t.matchRecords.orderId, t.invoices.orderId)))
      .where(and(eq(t.invoices.orgId, o), eq(t.invoices.status, "open"), sql`coalesce(${t.matchRecords.decision}, '') not in ('matched', 'matched_with_difference')`))
      .orderBy(asc(t.invoices.issuedAt), asc(t.invoices.orderId))).filter((r) => inEntityScope(ctx, r.i.entityId));

    // transfers no closed match uses
    const xfers = (await openRows(tx, o, "chain_transfers", await tx.select().from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, o), sql`${t.chainTransfers.source} <> 'provider_export'`,
      sql`(${t.chainTransfers.txHash}, ${t.chainTransfers.logIndex}) not in (select x->>'txHash', (x->>'logIndex')::int from match_records m cross join lateral jsonb_array_elements(m.chain->'transfers') x where m.org_id = ${o} and m.decision in ('matched', 'matched_with_difference') and x->>'txHash' is not null and x->>'logIndex' is not null)`))));

    // the addresses issued for orders, and the order each one names
    const quotes = await openRows(tx, o, "merchant_quotes", await tx.select().from(t.merchantQuotes).where(eq(t.merchantQuotes.orgId, o)));
    const links = await openRows(tx, o, "payment_links", await tx.select().from(t.paymentLinks).where(eq(t.paymentLinks.orgId, o)));
    const key = (network: string, a: string) => `${network}|${network === "tron" || network === "solana" ? a : a.toLowerCase()}`;
    const issued = new Map<string, Set<string>>();
    for (const q of [...quotes, ...links]) { const k = key(q.network, q.depositAddress); issued.set(k, (issued.get(k) ?? new Set()).add(q.orderId)); }
    const networkOf = new Map([...links, ...quotes].map((q) => [q.orderId, q.network]));
    const own = new Set([...quotes.map((q) => q.depositAddress), ...links.map((l) => l.depositAddress), ...wallets.map((w) => w.address)].map((a) => a.toLowerCase()));

    // which provider record a transfer belongs to, from the order's own stored match (never by amount)
    const orders = [...new Set(xfers.flatMap((x) => [...(issued.get(key(x.network, x.toAddress)) ?? [])]))];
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

    const payments: WbPayment[] = xfers.flatMap((x) => {
      const named = [...(issued.get(key(x.network, x.toAddress)) ?? [])];
      const orderId = named.length === 1 ? named[0] : null;
      const inv = orderId ? invoiceOf.get(orderId) : undefined;
      const entityId = inv?.entityId ?? x.entityId;
      // money the company itself moved out (a refund or a sweep) is not a payment waiting for an invoice
      if (!inEntityScope(ctx, entityId) || own.has(x.fromAddress.toLowerCase())) return [];
      const c = claim.get(`${x.txHash}|${x.logIndex}`);
      const credited = c?.creditedMinor && BigInt(c.creditedMinor) > 0n ? BigInt(c.creditedMinor) : null;
      const cur = inv?.currency ?? null;
      const policy = entityId ? policies[entityId] : undefined;
      if (c && credited !== null && isFiat(cur) && policy && fullyAllocated(credited, cur, approvedBy((a) => a.providerPaymentId === c.paymentId), policy)) return [];
      const proposal = c ? allocs.find((a) => a.providerPaymentId === c.paymentId && a.status !== "approved")?.status ?? null : null;
      const tok = tokens.find((k) => k.network === x.network && k.contract.toLowerCase() === x.tokenContract.toLowerCase());
      const ex = exceptions.find((e) => e.id === `EX-UR-${x.network}-${x.txHash}-${x.logIndex}`) ?? (orderId ? exceptions.find((e) => e.orderId === orderId) : undefined);
      return [{
        key: `${x.network}|${x.txHash}|${x.logIndex}`, entityId, network: x.network, txHash: x.txHash, at: x.blockTime.toISOString(), from: x.fromAddress,
        symbol: tok?.symbol ?? "Unlisted token", decimals: x.decimals, baseUnits: x.amountBaseUnits.toString(), finalised: x.finalised,
        claimOrderId: orderId, paymentId: c?.paymentId ?? null, creditedMinor: credited?.toString() ?? null, currency: credited !== null ? cur : null,
        exceptionId: ex?.id ?? null, proposal: proposal as WbPayment["proposal"],
      }];
    }).sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));

    const invoices: WbInvoice[] = invRows.flatMap(({ i }) => {
      const policy = policies[i.entityId];
      const open = i.amountMinor !== null && isFiat(i.currency) && policy ? openAmount(i.amountMinor, i.currency, approvedBy((a) => a.orderId === i.orderId), policy) : i.amountMinor;
      if (i.amountMinor !== null && open === null) return [];
      return [{ orderId: i.orderId, entityId: i.entityId, currency: i.currency, issuedAt: i.issuedAt.toISOString(), network: networkOf.get(i.orderId) ?? null, openMinor: open?.toString() ?? null, amountMinor: i.amountMinor?.toString() ?? null }];
    });
    return { payments, invoices, suggestions: suggestMatches(payments, invoices, policies), policies: wire, entities: ents.filter((e) => inEntityScope(ctx, e.id)).map((e) => ({ id: e.id, name: e.name, currency: e.functionalCurrency, utcOffsetMinutes: e.utcOffsetMinutes })), canPropose: can(ctx.role, "merchant_investigate") };
  }, { read: true });
}
