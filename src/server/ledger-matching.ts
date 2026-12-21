import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { FIAT_DECIMALS } from "@/lib/clearline/merchant/config";
import { instantOfLocalDay } from "@/lib/clearline/merchant/local-day";
import { sortLedgerInvoices, type LeftOut } from "@/lib/clearline/merchant/ledger-candidates";
import { can } from "./authz";
import { IdempotencyKey, idempotent, serverAudit } from "./control";
import { openRows } from "./crypto/fields";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { RequestRefused } from "./errors";
import { AccessDenied, inEntityScope, requireEntity, withTenant, type TenantContext } from "./tenant";

/**
 * v4 P3 (B101): invoices read from the accounting system (ledger_invoices) join matching when a person asks, never by
 * themselves: reading them stays reference data, as before. Each keeps the upload it came from, so retention removes it
 * with that upload. Nothing is written to the accounting system.
 */
async function sorted(tx: Tx, orgId: string, entity: { id: string }) {
  const rows = await openRows(tx, orgId, "ledger_invoices", await tx.select().from(t.ledgerInvoices).where(and(eq(t.ledgerInvoices.orgId, orgId), eq(t.ledgerInvoices.entityId, entity.id))));
  if (!rows.length) return { ready: [], left: {} };
  // an invoice number is unique in the organisation, so one another entity uses counts as known too
  const names = [...new Set(rows.flatMap((r) => (r.orderRef ? [r.invoiceNumber, r.orderRef] : [r.invoiceNumber])))], known = new Set<string>();
  for (let i = 0; i < names.length; i += 1000) {
    for (const x of await tx.select({ id: t.invoices.orderId }).from(t.invoices).where(and(eq(t.invoices.orgId, orgId), inArray(t.invoices.orderId, names.slice(i, i + 1000))))) known.add(x.id);
  }
  const closed = new Set((await tx.select({ p: t.periodLocks.period }).from(t.periodLocks).where(and(eq(t.periodLocks.orgId, orgId), eq(t.periodLocks.entityId, entity.id), eq(t.periodLocks.status, "locked")))).map((x) => x.p));
  return sortLedgerInvoices(rows.filter((r) => r.currency in FIAT_DECIMALS).map((r) => ({ ...r, month: r.issuedOn?.slice(0, 7) ?? null })), known, closed);
}

/** Per entity: how many invoices are ready to add, and why the others are not. Entities with nothing to add are left out. */
export async function ledgerInvoicesToMatch(ctx: TenantContext): Promise<{ entityId: string; ready: number; left: Partial<Record<LeftOut, number>> }[]> {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const having = new Set((await tx.selectDistinct({ e: t.ledgerInvoices.entityId }).from(t.ledgerInvoices).where(eq(t.ledgerInvoices.orgId, ctx.orgId))).map((x) => x.e));
    const out = [];
    for (const id of [...having].filter((e) => inEntityScope(ctx, e)).sort()) { const s = await sorted(tx, ctx.orgId, { id }); if (s.ready.length) out.push({ entityId: id, ready: s.ready.length, left: s.left }); }
    return out;
  }, { read: true });
}

/** Payment Operations or Finance (who may bring files in) adds them. The next reconciliation run uses them. */
export async function addLedgerInvoices(ctx: TenantContext, entityId: string, idempotencyKey: string) {
  if (!can(ctx.role, "merchant_upload")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  requireEntity(ctx, entityId);
  const key = IdempotencyKey.parse(idempotencyKey);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => idempotent(tx, ctx, key, { op: "ledger_invoices_add", entityId }, async () => {
    const [ent] = await tx.select().from(t.merchantEntities).where(and(eq(t.merchantEntities.orgId, ctx.orgId), eq(t.merchantEntities.id, entityId)));
    if (!ent) throw new AccessDenied(404, "Not found.");
    const { ready, left } = await sorted(tx, ctx.orgId, ent);
    if (!ready.length) throw new RequestRefused(409, "NOTHING_TO_ADD", "There is no open, unpaid invoice from your accounting system left to add.");
    const uploads = new Map((await tx.select({ id: t.uploads.id, at: t.uploads.createdAt }).from(t.uploads).where(and(eq(t.uploads.orgId, ctx.orgId), inArray(t.uploads.id, [...new Set(ready.map((r) => r.uploadId))])))).map((u) => [u.id, u.at]));
    const rows = ready.map((r) => ({
      orgId: ctx.orgId, orderId: r.invoiceNumber, entityId, amountMinor: r.totalMinor, currency: r.currency, status: "open",
      // as for an invoice file (B96): a date counts from the start of that day in the company's zone; without one, the day it was read
      issuedAt: r.issuedOn ? instantOfLocalDay(r.issuedOn, ent.utcOffsetMinutes) : uploads.get(r.uploadId) ?? new Date(),
      uploadId: r.uploadId, sourceRow: r.sourceRow, mappingTemplateId: r.mappingTemplateId, mappingTemplateVersion: r.mappingTemplateVersion, uploadedBy: r.uploadedBy,
    }));
    let added = 0;
    for (let i = 0; i < rows.length; i += 1000) added += (await tx.insert(t.invoices).values(rows.slice(i, i + 1000)).onConflictDoNothing().returning({ id: t.invoices.orderId })).length;
    await serverAudit(tx, ctx, "merchant_ledger_invoices_added", "merchant_entity", entityId, `${added} open invoice(s) read from the accounting system added to matching for ${entityId}`, { added, left });
    return { status: 201, body: { entityId, added, left } };
  }));
}
