/**
 * ledger-grade parts 4, 5 and 7 (drizzle/0092_audit_hash_chain.sql, drizzle/0093_daily_roots_disclosure.sql): the audit
 * chain's legacy links and erasures, signed daily Merkle roots, per-record disclosure salts and signed approval
 * statements. Every table is append-only (refuse_change), has org_id and forced row-level security.
 */
import { sql } from "drizzle-orm";
import { bigint, check, date, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { approvalDecisions, organizations } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/** The chain links of audit events written before 0092 (computed once by the migration). Hashes only. */
export const auditChainLegacy = pgTable("audit_chain_legacy", {
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  seq: bigint("seq", { mode: "number" }).notNull(),
  chainIndex: bigint("chain_index", { mode: "number" }).notNull(),
  prevHash: text("prev_hash").notNull(),
  hash: text("hash").notNull(),
  hashAlg: text("hash_alg").notNull().default("audit-chain-sha256-v1"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.chainIndex] }),
  unique("audit_chain_legacy_seq_uq").on(t.orgId, t.seq),
  check("audit_chain_legacy_hash_chk", sql`${t.hash} ~ '^[0-9a-f]{64}$' AND ${t.prevHash} ~ '^[0-9a-f]{64}$'`),
]);

/** The links of audit events deleted on purpose (retention, a merchant's erasure). Hashes only, never content. */
export const auditChainErasures = pgTable("audit_chain_erasures", {
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  chainIndex: bigint("chain_index", { mode: "number" }).notNull(),
  prevHash: text("prev_hash").notNull(),
  hash: text("hash").notNull(),
  hashAlg: text("hash_alg").notNull().default("audit-chain-sha256-v1"),
  reason: text("reason").notNull(),
  erasedAt: ts("erased_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.chainIndex] }),
  check("audit_chain_erasures_reason_chk", sql`${t.reason} IN ('retention', 'merchant_erasure')`),
  check("audit_chain_erasures_hash_chk", sql`${t.hash} ~ '^[0-9a-f]{64}$' AND ${t.prevHash} ~ '^[0-9a-f]{64}$'`),
]);

export const dailyMerkleRoots = pgTable("daily_merkle_roots", {
  id: uuid("id").notNull().defaultRandom().primaryKey(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  day: date("day", { mode: "string" }).notNull(),
  root: text("root").notNull(),
  leafCount: integer("leaf_count").notNull(),
  treeAlg: text("tree_alg").notNull().default("merkle-sha256-rfc6962-v1"),
  leafAlg: text("leaf_alg").notNull().default("clearline-leaf-v1"),
  /** The exact canonical JSON that was signed. */
  statement: text("statement").notNull(),
  signature: text("signature"),
  sigAlg: text("sig_alg"),
  keyId: text("key_id").notNull().default("unsigned"),
  computedBy: text("computed_by").notNull(),
  computedAt: ts("computed_at").notNull().defaultNow(),
}, (t) => [
  unique("daily_merkle_roots_uq").on(t.orgId, t.day, t.root, t.keyId),
  index("daily_merkle_roots_day_idx").on(t.orgId, t.day, t.computedAt),
  check("daily_merkle_roots_root_chk", sql`${t.root} ~ '^[0-9a-f]{64}$' AND ${t.leafCount} >= 0`),
  check("daily_merkle_roots_by_chk", sql`${t.computedBy} IN ('job', 'on_demand')`),
]);

/** The per-record random salt and exact record text behind a shared proof (ledger-grade part 5). Never leaves the organisation. */
export const recordDisclosures = pgTable("record_disclosures", {
  id: uuid("id").notNull().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  recordKind: text("record_kind").notNull(),
  recordId: text("record_id").notNull(),
  recordText: text("record_text").notNull(),
  salt: text("salt").notNull(),
  commitment: text("commitment").notNull(),
  hashAlg: text("hash_alg").notNull().default("disclosure-sha256-v1"),
  createdBy: text("created_by").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  index("record_disclosures_record_idx").on(t.orgId, t.recordKind, t.recordId, t.createdAt),
  check("record_disclosures_kind_chk", sql`${t.recordKind} IN ('payment')`),
  check("record_disclosures_hex_chk", sql`${t.salt} ~ '^[0-9a-f]{64}$' AND ${t.commitment} ~ '^[0-9a-f]{64}$'`),
]);

/** The signed statement of an approval decision, stored with it. */
export const approvalStatements = pgTable("approval_statements", {
  orgId: uuid("org_id").notNull(),
  decisionId: uuid("decision_id").notNull(),
  requestId: uuid("request_id").notNull(),
  statement: text("statement").notNull(),
  statementSha256: text("statement_sha256").notNull(),
  hashAlg: text("hash_alg").notNull().default("sha256-v1"),
  signature: text("signature"),
  sigAlg: text("sig_alg"),
  keyId: text("key_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.decisionId] }),
  foreignKey({ columns: [t.orgId, t.decisionId], foreignColumns: [approvalDecisions.orgId, approvalDecisions.id], name: "approval_statements_decision_fk" }),
  check("approval_statements_sha_chk", sql`${t.statementSha256} ~ '^[0-9a-f]{64}$'`),
]);
