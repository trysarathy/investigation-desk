import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import * as t from "./db/schema";
import { can } from "./authz";
import { inEntityScope, withTenant, type TenantContext } from "./tenant";

/** At most this many results per kind. */
export const PALETTE_LIMIT = 8;

const likeEscape = (q: string) => q.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * v1 design-fluid command palette search: payment references (order ids), exception ids and settlement batch ids that
 * contain the query, for the signed-in member's own organisation only. It runs in the same RLS-scoped read transaction
 * as every merchant read (withTenant, read) with the organisation filter as well, applies the member's entity scope,
 * and needs the "read" permission; an Auditor (one page of its own) gets nothing.
 */
export interface PaletteHit { id: string; label: string }
export interface PaletteResult { payments: string[]; exceptions: string[]; batches: string[]; transactions: PaletteHit[]; wallets: PaletteHit[]; customers: PaletteHit[] }
const NOTHING = (): PaletteResult => ({ payments: [], exceptions: [], batches: [], transactions: [], wallets: [], customers: [] });
/** A transaction hash or a wallet address is only searched from this many characters, so "0x" alone lists nothing. */
export const PALETTE_HEX_MIN = 6;

export async function paletteSearch(ctx: TenantContext, query: string): Promise<PaletteResult> {
  const q = query.trim().slice(0, 100);
  if (q.length < 2 || !can(ctx.role, "read") || can(ctx.role, "audit_download")) return NOTHING();
  const pattern = `%${likeEscape(q)}%`;
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const inv = await tx.select({ id: t.invoices.orderId, entityId: t.invoices.entityId }).from(t.invoices)
      .where(and(eq(t.invoices.orgId, ctx.orgId), sql`${t.invoices.orderId} ilike ${pattern}`)).orderBy(asc(t.invoices.orderId)).limit(PALETTE_LIMIT * 4);
    const ex = await tx.select({ id: t.reconExceptions.id, entityId: t.reconExceptions.entityId }).from(t.reconExceptions)
      .where(and(eq(t.reconExceptions.orgId, ctx.orgId), sql`${t.reconExceptions.id} ilike ${pattern}`)).orderBy(asc(t.reconExceptions.id)).limit(PALETTE_LIMIT * 4);
    const bt = await tx.select({ id: t.settlementBatches.batchId, entityId: t.settlementBatches.entityId }).from(t.settlementBatches)
      .where(and(eq(t.settlementBatches.orgId, ctx.orgId), sql`${t.settlementBatches.batchId} ilike ${pattern}`)).orderBy(asc(t.settlementBatches.batchId)).limit(PALETTE_LIMIT * 4);
    const pick = (rows: { id: string; entityId: string | null }[], needEntity: boolean) =>
      rows.filter((r) => (needEntity && !r.entityId ? false : inEntityScope(ctx, r.entityId))).map((r) => r.id).slice(0, PALETTE_LIMIT);
    const hits = (rows: { id: string; label: string; entityId: string | null }[]) => {
      const seen = new Set<string>();
      return rows.filter((r) => r.entityId && inEntityScope(ctx, r.entityId) && !seen.has(`${r.id}\u0000${r.label}`) && seen.add(`${r.id}\u0000${r.label}`))
        .map((r) => ({ id: r.id, label: r.label })).slice(0, PALETTE_LIMIT);
    };
    const hex = q.length >= PALETTE_HEX_MIN;
    // v4 M3a (B150, mockup top bar "Search tx hash, address, invoice, counterparty"): a transaction hash finds the payment
    // its stored match names; a watched wallet's address (or its label) finds that wallet's transactions (B187); a customer name from
    // the orders file finds its payments. Same RLS read transaction, organisation filter and entity scope as above.
    const txs = hex ? (await tx.execute(sql`select x->>'txHash' as label, m.order_id as id, i.entity_id as "entityId"
        from match_records m join invoices i on i.org_id = m.org_id and i.order_id = m.order_id
        cross join lateral jsonb_array_elements(coalesce(m.chain->'transfers', '[]'::jsonb)) x
        where m.org_id = ${ctx.orgId} and x->>'txHash' ilike ${pattern} order by 1, 2 limit ${PALETTE_LIMIT * 4}`)).rows as { id: string; label: string; entityId: string | null }[] : [];
    const wl = await tx.select({ id: t.entityWallets.address, label: t.entityWallets.label, entityId: t.entityWallets.entityId }).from(t.entityWallets)
      .where(and(eq(t.entityWallets.orgId, ctx.orgId), sql`${t.entityWallets.removedAt} is null`,
        hex ? sql`(${t.entityWallets.address} ilike ${pattern} or ${t.entityWallets.label} ilike ${pattern})` : sql`${t.entityWallets.label} ilike ${pattern}`))
      .orderBy(asc(t.entityWallets.label), asc(t.entityWallets.address)).limit(PALETTE_LIMIT * 4);
    const cu = await tx.select({ id: t.invoices.orderId, label: t.invoices.customer, entityId: t.invoices.entityId }).from(t.invoices)
      .where(and(eq(t.invoices.orgId, ctx.orgId), sql`${t.invoices.customer} ilike ${pattern}`)).orderBy(asc(t.invoices.customer), asc(t.invoices.orderId)).limit(PALETTE_LIMIT * 4);
    return {
      payments: pick(inv, true), exceptions: pick(ex, false), batches: pick(bt, true),
      transactions: hits(txs), wallets: hits(wl.map((w) => ({ ...w, label: `${w.label} · ${w.id}` }))),
      customers: hits(cu.map((c) => ({ id: c.id, label: `${c.label} · ${c.id}`, entityId: c.entityId }))),
    };
  }, { read: true });
}
