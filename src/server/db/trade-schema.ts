/**
 * v1/ledger-grade part 6 (drizzle/0094): documentary trade finance, behind CLEARLINE_TRADE_FINANCE=1. Every table is
 * insert-only for the app (a change is a new version); forced RLS per organisation; hidden from an Auditor. The check
 * constraints, the decision guard and the policies live in the migration.
 */
import { bigint, boolean, date, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { organizations, users } from "./schema";
import { bankLines, invoices } from "./merchant-schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const org = () => uuid("org_id").notNull().references(() => organizations.id);

export const tradeCases = pgTable("trade_cases", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(),
  reference: text("reference").notNull(), title: text("title").notNull(),
  createdBy: text("created_by").notNull().references(() => users.id), createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.orgId, t.id] }), uniqueIndex("trade_cases_reference_uq").on(t.orgId, t.reference)]);

export const tradeParties = pgTable("trade_parties", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(), caseId: uuid("case_id").notNull(),
  role: text("role").notNull(), name: text("name").notNull(), address: text("address"), country: text("country"), identifier: text("identifier"),
  source: text("source").notNull(),
  createdBy: text("created_by").notNull().references(() => users.id), createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.caseId], foreignColumns: [tradeCases.orgId, tradeCases.id], name: "trade_parties_org_id_case_id_fkey" }),
  index("trade_parties_case_idx").on(t.orgId, t.caseId, t.role, t.createdAt),
]);

export const tradeDocuments = pgTable("trade_documents", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(), caseId: uuid("case_id").notNull(),
  docType: text("doc_type").notNull(), version: integer("version").notNull(),
  originalName: text("original_name").notNull(), mediaType: text("media_type").notNull(), byteSize: integer("byte_size").notNull(),
  /** SHA-256 of the file as uploaded (an imported file hash), algorithm id 'sha256-v1'. */
  contentSha256: text("content_sha256").notNull(), hashAlgorithm: text("hash_algorithm").notNull().default("sha256-v1"),
  storageKey: text("storage_key").notNull(), encrypted: boolean("encrypted").notNull(),
  fields: jsonb("fields").$type<Record<string, string>>().notNull().default({}), fieldsSource: text("fields_source").notNull(),
  uploadedBy: text("uploaded_by").notNull().references(() => users.id), uploadedAt: ts("uploaded_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.caseId], foreignColumns: [tradeCases.orgId, tradeCases.id], name: "trade_documents_org_id_case_id_fkey" }),
  uniqueIndex("trade_documents_version_uq").on(t.orgId, t.caseId, t.docType, t.version),
  index("trade_documents_uploader_idx").on(t.orgId, t.caseId, t.uploadedBy),
]);

export const tradeLcTerms = pgTable("trade_lc_terms", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(), caseId: uuid("case_id").notNull(),
  version: integer("version").notNull(), source: text("source").notNull(), documentId: uuid("document_id"),
  lcNumber: text("lc_number"), issueDate: date("issue_date", { mode: "string" }),
  currency: text("currency").notNull(), amountMinor: bigint("amount_minor", { mode: "bigint" }).notNull(),
  tolerancePlusPct: integer("tolerance_plus_pct").notNull().default(0), toleranceMinusPct: integer("tolerance_minus_pct").notNull().default(0),
  expiryDate: date("expiry_date", { mode: "string" }).notNull(), expiryPlace: text("expiry_place"),
  latestShipmentDate: date("latest_shipment_date", { mode: "string" }), presentationPeriodDays: integer("presentation_period_days").notNull().default(21),
  portOfLoading: text("port_of_loading"), portOfDischarge: text("port_of_discharge"), goodsDescription: text("goods_description"),
  quantity: numeric("quantity", { precision: 21, scale: 6 }), quantityUnit: text("quantity_unit"),
  requiredDocuments: jsonb("required_documents").$type<{ type: string | null; text: string }[]>().notNull().default([]),
  partialShipmentsAllowed: boolean("partial_shipments_allowed"), transhipmentAllowed: boolean("transhipment_allowed"),
  insuranceCoverPct: integer("insurance_cover_pct").notNull().default(110), tenor: text("tenor"),
  notes: jsonb("notes").$type<string[]>().notNull().default([]),
  createdBy: text("created_by").notNull().references(() => users.id), createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.caseId], foreignColumns: [tradeCases.orgId, tradeCases.id], name: "trade_lc_terms_org_id_case_id_fkey" }),
  foreignKey({ columns: [t.orgId, t.documentId], foreignColumns: [tradeDocuments.orgId, tradeDocuments.id], name: "trade_lc_terms_org_id_document_id_fkey" }),
  uniqueIndex("trade_lc_terms_version_uq").on(t.orgId, t.caseId, t.version),
]);

export const tradeCheckRuns = pgTable("trade_check_runs", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(), caseId: uuid("case_id").notNull(), termsId: uuid("terms_id").notNull(),
  presentationDate: date("presentation_date", { mode: "string" }), documentIds: jsonb("document_ids").$type<string[]>().notNull(),
  engineVersion: text("engine_version").notNull(), inputSha256: text("input_sha256").notNull(), findingCount: integer("finding_count").notNull(),
  runBy: text("run_by").notNull().references(() => users.id), runAt: ts("run_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.caseId], foreignColumns: [tradeCases.orgId, tradeCases.id], name: "trade_check_runs_org_id_case_id_fkey" }),
  foreignKey({ columns: [t.orgId, t.termsId], foreignColumns: [tradeLcTerms.orgId, tradeLcTerms.id], name: "trade_check_runs_org_id_terms_id_fkey" }),
  uniqueIndex("trade_check_runs_input_uq").on(t.orgId, t.caseId, t.inputSha256),
]);

export interface StoredSide { source: string; field: string; label: string; value: string | null }
export const tradeFindings = pgTable("trade_findings", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(), caseId: uuid("case_id").notNull(), runId: uuid("run_id").notNull(),
  seq: integer("seq").notNull(), code: text("code").notNull(), severity: text("severity").notNull(), message: text("message").notNull(),
  sideA: jsonb("side_a").$type<StoredSide>().notNull(), sideB: jsonb("side_b").$type<StoredSide>().notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.caseId], foreignColumns: [tradeCases.orgId, tradeCases.id], name: "trade_findings_org_id_case_id_fkey" }),
  foreignKey({ columns: [t.orgId, t.runId], foreignColumns: [tradeCheckRuns.orgId, tradeCheckRuns.id], name: "trade_findings_org_id_run_id_fkey" }),
  uniqueIndex("trade_findings_seq_uq").on(t.orgId, t.runId, t.seq),
]);

export const tradeFindingDecisions = pgTable("trade_finding_decisions", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(), caseId: uuid("case_id").notNull(), findingId: uuid("finding_id").notNull(),
  decision: text("decision").$type<"accept" | "reject">().notNull(), reason: text("reason").notNull(),
  decidedBy: text("decided_by").notNull().references(() => users.id), decidedAt: ts("decided_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.caseId], foreignColumns: [tradeCases.orgId, tradeCases.id], name: "trade_finding_decisions_org_id_case_id_fkey" }),
  foreignKey({ columns: [t.orgId, t.findingId], foreignColumns: [tradeFindings.orgId, tradeFindings.id], name: "trade_finding_decisions_org_id_finding_id_fkey" }),
  uniqueIndex("trade_finding_decisions_one_uq").on(t.orgId, t.findingId),
]);

export const tradeCasePayments = pgTable("trade_case_payments", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(), caseId: uuid("case_id").notNull(),
  kind: text("kind").$type<"payment" | "bank_line" | "chain_transfer">().notNull(),
  orderId: text("order_id"), bankLineId: text("bank_line_id"), chainNetwork: text("chain_network"), chainTxHash: text("chain_tx_hash"), chainLogIndex: integer("chain_log_index"),
  note: text("note"), linkedBy: text("linked_by").notNull().references(() => users.id), linkedAt: ts("linked_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.caseId], foreignColumns: [tradeCases.orgId, tradeCases.id], name: "trade_case_payments_org_id_case_id_fkey" }),
  foreignKey({ columns: [t.orgId, t.orderId], foreignColumns: [invoices.orgId, invoices.orderId], name: "trade_case_payments_org_id_order_id_fkey" }),
  foreignKey({ columns: [t.orgId, t.bankLineId], foreignColumns: [bankLines.orgId, bankLines.lineId], name: "trade_case_payments_org_id_bank_line_id_fkey" }),
]);
