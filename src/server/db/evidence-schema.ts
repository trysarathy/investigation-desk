/**
 * v1/ledger-grade part 3: the consumption ledger of single-use evidence (UTXO-style). Security, the exact-split check
 * and the double-consumption guard live in the database: drizzle/0091_evidence_consumptions.sql. A row is never
 * deleted or changed, only released once. Amounts are exact (numeric(78,0): fiat minor units or token base units).
 */
import { numeric, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import type { ConsumerKind, EvidenceKind } from "@/lib/clearline/merchant/evidence-use";
import { organizations } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const exact = (name: string) => numeric(name, { precision: 78, scale: 0 });

export const evidenceConsumptions = pgTable("evidence_consumptions", {
  orgId: uuid("org_id").notNull().references(() => organizations.id), id: uuid("id").notNull().defaultRandom(), entityId: text("entity_id").notNull(),
  evidenceKind: text("evidence_kind").$type<EvidenceKind>().notNull(), evidenceKey: text("evidence_key").notNull(), evidenceAmount: exact("evidence_amount").notNull(),
  share: text("share").$type<"whole" | "part">().notNull().default("whole"), consumerKind: text("consumer_kind").$type<ConsumerKind>().notNull(), consumerId: text("consumer_id").notNull(),
  amount: exact("amount").notNull(), runId: uuid("run_id"), createdBy: text("created_by"), reason: text("reason"), createdAt: ts("created_at").notNull().defaultNow(),
  releasedAt: ts("released_at"), releasedByRunId: uuid("released_by_run_id"), releasedBy: text("released_by"),
}, (t) => [primaryKey({ columns: [t.orgId, t.id] })]);
