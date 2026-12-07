/**
 * feat/split-payments (drizzle/0103): a part of a provider payment allocated to an invoice. One payment can pay several
 * invoices and several payments can pay one invoice. Amounts in the invoice currency's integer minor units. Created as
 * a draft by a maker; approved only through the existing maker-checker (approval_requests kind 'merchant_allocation',
 * subject = the provider payment ID) by a different approver. Nothing here moves or holds money.
 */
import { sql } from "drizzle-orm";
import { bigint, check, foreignKey, index, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.entityId], foreignColumns: [merchantEntities.orgId, merchantEntities.id], name: "payment_allocations_org_id_entity_id_merchant_entities_org_id_id_fk" }),
  foreignKey({ columns: [t.orgId, t.orderId], foreignColumns: [invoices.orgId, invoices.orderId], name: "payment_allocations_org_id_order_id_invoices_org_id_order_id_fk" }),
  foreignKey({ columns: [t.orgId, t.providerPaymentId], foreignColumns: [providerPaymentRecords.orgId, providerPaymentRecords.providerPaymentId], name: "payment_allocations_payment_fk" }),
  check("payment_allocations_amount_chk", sql`${t.amountMinor} > 0`),
  check("payment_allocations_not_maker_chk", sql`${t.approvedBy} is null or ${t.approvedBy} <> ${t.createdBy}`),
  uniqueIndex("payment_allocations_one_open").on(t.orgId, t.providerPaymentId, t.orderId).where(sql`${t.status} in ('draft', 'awaiting_approval')`),
  uniqueIndex("payment_allocations_one_approved").on(t.orgId, t.providerPaymentId, t.orderId).where(sql`${t.status} = 'approved'`),
  index("payment_allocations_by_order").on(t.orgId, t.orderId).where(sql`${t.status} = 'approved'`),
  index("payment_allocations_by_payment").on(t.orgId, t.providerPaymentId),
]);
