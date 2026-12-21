import "server-only";
import { and, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import type { Tx } from "./db/client";
import { openRows } from "./crypto/fields";
import * as t from "./db/schema";

/**
 * v4 P3: which stored transfers are "receipts": money that reached one of the company's own addresses and that no
 * provider record claims. Used by the Reconciliation workbench and by allocations, so both apply one rule.
 */
type Transfer = Pick<typeof t.chainTransfers.$inferSelect, "network" | "txHash" | "logIndex" | "fromAddress" | "toAddress">;
const addr = (network: string, a: string) => `${network}|${network === "tron" || network === "solana" ? a : a.toLowerCase()}`;
const CLOSED = sql`m.decision in ('matched', 'matched_with_difference')`;

/** The listed token a transfer's contract is, exactly (base58 is case-sensitive), or undefined: an unlisted one is never valued. */
export const listedToken = <T extends { network: string; contract: string }>(tokens: readonly T[], x: { network: string; tokenContract: string }): T | undefined =>
  tokens.find((k) => k.network === x.network && addr(k.network, k.contract) === addr(x.network, x.tokenContract));

/** The (tx hash, log index) pairs a closed match of this organisation already uses. */
export const closedTransfers = (orgId: string): SQL => sql`(select x->>'txHash', (x->>'logIndex')::int from match_records m cross join lateral jsonb_array_elements(m.chain->'transfers') x where m.org_id = ${orgId} and ${CLOSED} and x->>'txHash' is not null and x->>'logIndex' is not null)`;

/**
 * An allocation of a receipt counts only while the chain still shows the transfer as final and no closed match uses it:
 * a reorganised transfer pays nothing, and one transfer never pays twice. An allocation of a provider payment always passes.
 */
export const allocationCounts = (orgId: string): SQL => sql`(${t.paymentAllocations.receiptNetwork} is null or (
  exists (select 1 from chain_transfers c where c.org_id = ${orgId} and c.network = ${t.paymentAllocations.receiptNetwork} and c.tx_hash = ${t.paymentAllocations.receiptTxHash}
    and c.log_index = ${t.paymentAllocations.receiptLogIndex} and c.source <> 'provider_export' and c.finalised)
  and (${t.paymentAllocations.receiptTxHash}, ${t.paymentAllocations.receiptLogIndex}) not in ${closedTransfers(orgId)}))`;

export async function receiptRules(tx: Tx, orgId: string) {
  const o = orgId;
  const quotes = await openRows(tx, o, "merchant_quotes", await tx.select().from(t.merchantQuotes).where(eq(t.merchantQuotes.orgId, o)));
  const links = await openRows(tx, o, "payment_links", await tx.select().from(t.paymentLinks).where(eq(t.paymentLinks.orgId, o)));
  const wallets = await tx.select({ address: t.entityWallets.address }).from(t.entityWallets).where(eq(t.entityWallets.orgId, o));
  const issued = new Map<string, Set<string>>();
  for (const q of [...quotes, ...links]) { const k = addr(q.network, q.depositAddress); issued.set(k, (issued.get(k) ?? new Set()).add(q.orderId)); }
  const ours = new Set([...quotes.map((q) => q.depositAddress), ...links.map((l) => l.depositAddress), ...wallets.map((w) => w.address)].map((a) => a.toLowerCase()));

  // the orders a provider record names, and the transactions a provider's file names
  const orderOf = new Map<string, string>([...quotes.map((q) => [`q|${q.quoteId}`, q.orderId] as const), ...links.map((l) => [`l|${l.linkId}`, l.orderId] as const)]);
  const recorded = new Set((await tx.selectDistinct({ q: t.providerPaymentRecords.quoteId, l: t.providerPaymentRecords.linkId }).from(t.providerPaymentRecords).where(eq(t.providerPaymentRecords.orgId, o)))
    .flatMap((r) => [r.q ? orderOf.get(`q|${r.q}`) : undefined, r.l ? orderOf.get(`l|${r.l}`) : undefined]));
  const named = new Set((await tx.selectDistinct({ n: t.chainTransfers.network, h: t.chainTransfers.txHash }).from(t.chainTransfers)
    .where(and(eq(t.chainTransfers.orgId, o), eq(t.chainTransfers.source, "provider_export")))).map((r) => `${r.n}|${r.h.toLowerCase()}`));
  // the engine's own finding that no provider record claims a transfer to an order's address
  const unidentified = new Set((await tx.select({ id: t.reconExceptions.id }).from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, o), sql`${t.reconExceptions.id} like 'EX-UR-%'`))).map((r) => r.id));

  const ordersAt = (x: Transfer) => [...(issued.get(addr(x.network, x.toAddress)) ?? [])];
  return {
    quotes, links, ordersAt,
    /** Money the company itself moved: a refund or a sweep, never a payment in. */
    sentByUs: (x: Transfer) => ours.has(x.fromAddress.toLowerCase()),
    unclaimed: (x: Transfer) => ours.has(x.toAddress.toLowerCase()) && !ours.has(x.fromAddress.toLowerCase()) && !named.has(`${x.network}|${x.txHash.toLowerCase()}`)
      && (!ordersAt(x).some((id) => recorded.has(id)) || unidentified.has(`EX-UR-${x.network}-${x.txHash}-${x.logIndex}`)),
  };
}

/** The currencies an entity's fiat-priced invoices use, its own currency first: a receipt is valued in the first with a rate. */
export async function invoiceCurrencies(tx: Tx, orgId: string, entityIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!entityIds.length) return out;
  const rows = await tx.selectDistinct({ e: t.invoices.entityId, c: t.invoices.currency, own: t.merchantEntities.functionalCurrency }).from(t.invoices)
    .innerJoin(t.merchantEntities, and(eq(t.merchantEntities.orgId, t.invoices.orgId), eq(t.merchantEntities.id, t.invoices.entityId)))
    .where(and(eq(t.invoices.orgId, orgId), inArray(t.invoices.entityId, entityIds), isNotNull(t.invoices.amountMinor)));
  for (const r of rows.sort((a, b) => Number(b.c === b.own) - Number(a.c === a.own) || a.c.localeCompare(b.c))) out.set(r.e, [...(out.get(r.e) ?? []), r.c]);
  return out;
}
