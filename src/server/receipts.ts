import "server-only";
import { and, asc, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { FIAT_DECIMALS } from "@/lib/clearline/merchant/config";
import { fmtToken, toFiatMinor } from "@/lib/clearline/merchant/amounts";
import type { FiatCurrency } from "@/lib/clearline/merchant/types";
import type { MatchedReceipt } from "@/lib/clearline/merchant/receipt-journal";
import { fullyAllocated } from "@/lib/clearline/merchant/workbench";
import type { Tx } from "./db/client";
import { openRows } from "./crypto/fields";
import * as t from "./db/schema";
import { normRate } from "./merchant-store";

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

  // Which transfers a provider record claims, by the engine's own rule (recordFor in match.ts), read from the records as
  // they are now and not from the last run: a record that names a transaction claims that one; a record that names none
  // claims whatever reached the address of its link, or of its quote.
  const lk = (n: string, h: string) => `${n}|${h.toLowerCase()}`;
  const named = new Set((await tx.selectDistinct({ n: t.chainTransfers.network, h: t.chainTransfers.txHash }).from(t.chainTransfers)
    .where(and(eq(t.chainTransfers.orgId, o), eq(t.chainTransfers.source, "provider_export")))).map((r) => lk(r.n, r.h)));
  const open = new Set<string>();
  for (const r of await tx.select({ q: t.providerPaymentRecords.quoteId, l: t.providerPaymentRecords.linkId, record: t.providerPaymentRecords.record }).from(t.providerPaymentRecords).where(eq(t.providerPaymentRecords.orgId, o))) {
    const ref = (r.record as { transferRef?: { network: string; txHash: string } } | null)?.transferRef;
    if (ref?.txHash) named.add(lk(ref.network, ref.txHash));
    else if (r.l || r.q) open.add(r.l ? `l|${r.l}` : `q|${r.q}`);
  }
  const refsAt = new Map<string, string[]>();
  for (const [x, refs] of [...quotes.map((q) => [q, [`q|${q.quoteId}`]] as const), ...links.map((l) => [l, [`l|${l.linkId}`, `q|${l.quoteId}`]] as const)]) {
    const k = addr(x.network, x.depositAddress); refsAt.set(k, [...(refsAt.get(k) ?? []), ...refs]);
  }

  const ordersAt = (x: Transfer) => [...(issued.get(addr(x.network, x.toAddress)) ?? [])];
  const claimed = (x: Transfer) => named.has(lk(x.network, x.txHash)) || (refsAt.get(addr(x.network, x.toAddress)) ?? []).some((r) => open.has(r));
  return {
    quotes, links, ordersAt,
    /** A provider record names this transaction, or names none and belongs to the address it reached. */
    claimed,
    /** Money the company itself moved: a refund or a sweep, never a payment in. */
    sentByUs: (x: Transfer) => ours.has(x.fromAddress.toLowerCase()),
    unclaimed: (x: Transfer) => ours.has(x.toAddress.toLowerCase()) && !ours.has(x.fromAddress.toLowerCase()) && !claimed(x),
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

/** The engine's "unidentified receipt" exception for a transfer (match.ts, M2.reference.unidentified_receipt). */
export const RECEIPT_EXCEPTION_PREFIX = "EX-UR-";
export const receiptExceptionId = (x: { network: string; txHash: string; logIndex: number }) => `${RECEIPT_EXCEPTION_PREFIX}${x.network}-${x.txHash}-${x.logIndex}`;

/**
 * Every receipt with an approved match that still counts, valued at the rate the Approver approved. `covered`: what two
 * people matched is the whole payment, within the entity's tolerance.
 */
export async function matchedReceipts(tx: Tx, orgId: string): Promise<MatchedReceipt[]> {
  const a = t.paymentAllocations;
  const rows = await tx.select().from(a).where(and(eq(a.orgId, orgId), eq(a.status, "approved"), isNotNull(a.receiptNetwork), allocationCounts(orgId))).orderBy(asc(a.createdAt), asc(a.orderId));
  if (!rows.length) return [];
  const policies = new Map((await tx.select().from(t.merchantPolicy).where(eq(t.merchantPolicy.orgId, orgId))).map((p) => [p.entityId, p]));
  const entities = new Map((await tx.select().from(t.merchantEntities).where(eq(t.merchantEntities.orgId, orgId))).map((e) => [e.id, e]));
  const tokens = await tx.select().from(t.tokenConfig);
  const moved = await openRows(tx, orgId, "chain_transfers", await tx.select().from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, orgId), eq(t.chainTransfers.finalised, true),
    sql`${t.chainTransfers.source} <> 'provider_export'`, inArray(t.chainTransfers.txHash, [...new Set(rows.map((r) => r.receiptTxHash!))]))));
  return moved.flatMap((x): MatchedReceipt[] => {
    const mine = rows.filter((r) => r.receiptNetwork === x.network && r.receiptTxHash === x.txHash && r.receiptLogIndex === x.logIndex), [m] = mine;
    const p = m && policies.get(m.entityId), entity = m && entities.get(m.entityId), currency = m?.currency as FiatCurrency, token = listedToken(tokens, x);
    if (!p || !entity || !token || !(currency in FIAT_DECIMALS)) return [];
    const units = BigInt(x.amountBaseUnits), rate = normRate(m.valueRate!), valueMinor = toFiatMinor(units, x.decimals, rate, currency);
    return [{
      network: x.network, txHash: x.txHash, logIndex: x.logIndex, entity, currency, valueMinor, at: x.blockTime.toISOString(),
      covered: fullyAllocated(valueMinor, currency, mine.map((r) => r.amountMinor), { tolerancePct: p.toleranceBps, toleranceAbsMinor: p.toleranceAbsMinor, toleranceCombine: p.toleranceCombine as "larger" | "smaller" }),
      valuation: `${fmtToken(units, x.decimals, token.symbol)} at ${rate} ${currency} per ${token.symbol} (${m.valueRateSource})`,
      allocations: mine.map((r) => ({ orderId: r.orderId, amountMinor: r.amountMinor })),
    }];
  });
}

/**
 * The unidentified-receipt exceptions that approved matches answer in full. A payment matched in part keeps its
 * exception, so the rest is not forgotten.
 */
export const explainedReceipts = async (tx: Tx, orgId: string): Promise<Set<string>> => new Set((await matchedReceipts(tx, orgId)).filter((r) => r.covered).map(receiptExceptionId));
