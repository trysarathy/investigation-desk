import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { ledgerFacts, withOwnDue } from "@/lib/clearline/merchant/invoices-view";
import { can } from "./authz";
import { openRows } from "./crypto/fields";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { AccessDenied, inEntityScope, withTenant, type TenantContext } from "./tenant";

/**
 * B224 (mockup 02-transactions "From: Lumen Retail"): the customer of each invoice on the page shown, read exactly as
 * the Invoices screen, the Exceptions queue and the detail panel read it (B127 the accounting system's contact first,
 * B131 the orders file's sealed customer opened at read). Same entity only, entity scope kept; an order with no
 * customer on file is left out (never guessed). Whether the list may name the payer is decided by `fromNamesPayer`
 * (only engine-matched rows). Screen only: the CSV and /v1 map their own fields and do not carry it.
 */
export async function invoiceCustomers(ctx: TenantContext, orderIds: readonly string[]): Promise<Map<string, string>> {
  if (!can(ctx.role, "read")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow this.`);
  const ids = [...new Set(orderIds)];
  if (ids.length === 0) return new Map();
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => customersIn(tx, ctx, ids), { read: true });
}

/**
 * The same read inside an open tenant transaction: B350 lets the Transactions search find a payment by the customer
 * its From column names, so the payments page (`merchantPaymentsPage`) and its CSV read them for every engine-matched
 * payment when a search is given. The caller has already checked the read permission.
 */
export async function customersIn(tx: Tx, ctx: TenantContext, orderIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(orderIds)];
  if (ids.length === 0) return new Map();
  const o = ctx.orgId;
  const invs = (await openRows(tx, o, "invoices", await tx.select().from(t.invoices).where(and(eq(t.invoices.orgId, o), inArray(t.invoices.orderId, ids)))))
    .filter((i) => inEntityScope(ctx, i.entityId));
  if (invs.length === 0) return new Map();
  const entities = [...new Set(invs.map((i) => i.entityId))];
  const facts = ledgerFacts((await openRows(tx, o, "ledger_invoices", await tx.select().from(t.ledgerInvoices)
    .where(and(eq(t.ledgerInvoices.orgId, o), inArray(t.ledgerInvoices.entityId, entities))))).filter((l) => inEntityScope(ctx, l.entityId)));
  const out = new Map<string, string>();
  for (const i of invs) {
    const c = withOwnDue(facts(i.entityId, i.orderId), i.dueOn, i.customer).customer;
    if (c) out.set(i.orderId, c);
  }
  return out;
}
