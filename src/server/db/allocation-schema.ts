/**
 * B1: payment allocations (split payments). Which part of a payment (a chain transfer) settles which invoice. The
 * maker-checker rule, the "never more than the payment" check and the allowed moves live in the database:
 * drizzle/0103_payment_allocations.sql. Amounts are exact (numeric(78,0): token base units or fiat minor units).
 */
import { numeric, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organizations } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const exact = (name: string) => numeric(name, { precision: 78, scale: 0 });

export type AllocationStatus = "proposed" | "confirmed" | "released";

export const paymentAllocations = pgTable("payment_allocations", {
  orgId: uuid("org_id").notNull().references(() => organizations.id), id: uuid("id").notNull().defaultRandom(), entityId: text("entity_id").notNull(),
  paymentKey: text("payment_key").notNull(), paymentBaseUnits: exact("payment_base_units").notNull(), orderId: text("order_id").notNull(),
  amountBaseUnits: exact("amount_base_units").notNull(), amountMinor: exact("amount_minor").notNull(), currency: text("currency").notNull(),
  status: text("status").$type<AllocationStatus>().notNull().default("proposed"), source: text("source").$type<"person" | "suggestion">().notNull().default("person"),
  reason: text("reason").notNull(), proposedBy: text("proposed_by").notNull(), proposedAt: ts("proposed_at").notNull().defaultNow(),
  confirmedBy: text("confirmed_by"), confirmedAt: ts("confirmed_at"), releasedBy: text("released_by"), releasedAt: ts("released_at"), releaseReason: text("release_reason"),
}, (t) => [primaryKey({ columns: [t.orgId, t.id] })]);
