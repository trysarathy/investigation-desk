/**
 * feat/split-payments (drizzle/0103): a part of a provider payment allocated to an invoice. One payment can pay several
 * invoices and several payments can pay one invoice. Amounts in the invoice currency's integer minor units. Created as
 * a draft by a maker; approved only through the existing maker-checker (approval_requests kind 'merchant_allocation',
 * subject = the provider payment ID, or a receipt's own ID) by a different approver. Nothing here moves or holds money.
 */
import { sql } from "drizzle-orm";
import { bigint, check, foreignKey, index, integer, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { invoices, merchantEntities, providerPaymentRecords } from "./merchant-schema";
import { organizations, users } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const ALLOCATION_STATUSES = ["draft", "awaiting_approval", "approved", "rejected", "removed"] as const;
export type AllocationStatus = (typeof ALLOCATION_STATUSES)[number];

export const paymentAllocations = pgTable("payment_allocations", {
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  id: uuid("id").notNull().defaultRandom(),
  entityId: text("entity_id").notNull(),
  providerPaymentId: text("provider_payment_id").notNull(),
  orderId: text("order_id").notNull(),
  amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  currency: text("currency").notNull(),
  ruleId: text("rule_id").$type<"M4.split.sum" | "M4.split.manual">().notNull(),
  explanation: text("explanation").notNull(),
  status: text("status").$type<AllocationStatus>().notNull().default("draft"),
  createdBy: text("created_by").notNull().references(() => users.id),
  approvedBy: text("approved_by").references(() => users.id),
  approvalRequestId: uuid("approval_request_id"),
  decisionReason: text("decision_reason"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  approvedAt: ts("approved_at"),
  // v4 P3 (drizzle/0123): a receipt (a transfer to the company's own wallet that no provider record claims) and the rate
  // that values it. All six are set, or none; provider_payment_id is then 'onchain:<network>:<tx hash>:<log index>'.
  receiptNetwork: text("receipt_network"), receiptTxHash: text("receipt_tx_hash"), receiptLogIndex: integer("receipt_log_index"),
  valueRate: numeric("value_rate", { precision: 24, scale: 10 }), valueRateSource: text("value_rate_source"), valueRateAt: ts("value_rate_at"),
  /** The provider record's ID, or NULL for a receipt: what the foreign key checks. */
  providerRecordId: text("provider_record_id").generatedAlwaysAs(sql`CASE WHEN receipt_network IS NULL THEN provider_payment_id END`),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.entityId], foreignColumns: [merchantEntities.orgId, merchantEntities.id], name: "payment_allocations_org_id_entity_id_merchant_entities_org_id_id_fk" }),
  foreignKey({ columns: [t.orgId, t.orderId], foreignColumns: [invoices.orgId, invoices.orderId], name: "payment_allocations_org_id_order_id_invoices_org_id_order_id_fk" }),
  foreignKey({ columns: [t.orgId, t.providerRecordId], foreignColumns: [providerPaymentRecords.orgId, providerPaymentRecords.providerPaymentId], name: "payment_allocations_payment_fk" }),
  check("payment_allocations_amount_chk", sql`${t.amountMinor} > 0`),
  check("payment_allocations_receipt_chk", sql`num_nonnulls(${t.receiptNetwork}, ${t.receiptTxHash}, ${t.receiptLogIndex}, ${t.valueRate}, ${t.valueRateSource}, ${t.valueRateAt}) in (0, 6)
    and (${t.receiptNetwork} is null or (${t.providerPaymentId} = 'onchain:' || ${t.receiptNetwork} || ':' || ${t.receiptTxHash} || ':' || ${t.receiptLogIndex}::text and ${t.valueRate} > 0 and length(${t.valueRateSource}) between 3 and 200))`),
  check("payment_allocations_not_maker_chk", sql`${t.approvedBy} is null or ${t.approvedBy} <> ${t.createdBy}`),
  uniqueIndex("payment_allocations_one_open").on(t.orgId, t.providerPaymentId, t.orderId).where(sql`${t.status} in ('draft', 'awaiting_approval')`),
  uniqueIndex("payment_allocations_one_approved").on(t.orgId, t.providerPaymentId, t.orderId).where(sql`${t.status} = 'approved'`),
  index("payment_allocations_by_order").on(t.orgId, t.orderId).where(sql`${t.status} = 'approved'`),
  index("payment_allocations_by_payment").on(t.orgId, t.providerPaymentId),
]);
