/**
 * rc6 Merchant Reconciliation schema. Tenancy: provider (organizations.kind = 'provider') → merchant (an rc5
 * organisation, kind = 'merchant', provider_org_id) → merchant_entity. Every merchant table carries org_id (the
 * merchant) and a composite key (org_id, id); RLS (drizzle/0007_merchant_security.sql) limits rows to the merchant's
 * members, plus read access for the provider ONLY under an explicit, unrevoked 'full' grant. Without one, a provider
 * sees aggregates only (SECURITY DEFINER function provider_merchant_health).
 *
 * Amounts: fiat in integer minor units (bigint); tokens in base units (numeric(78,0), exact) with their decimals;
 * rates as exact numeric. Nothing here moves or holds money.
 */
import { sql } from "drizzle-orm";
import {
  bigint, boolean, check, date, foreignKey, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid,
} from "drizzle-orm/pg-core";
import { organizations, users } from "./schema";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const money = (name: string) => bigint(name, { mode: "bigint" });
const baseUnits = (name: string) => numeric(name, { precision: 78, scale: 0 });
const rate = (name: string) => numeric(name, { precision: 24, scale: 10 });
const org = () => uuid("org_id").notNull().references(() => organizations.id);
const CUR = (c: unknown) => sql`${c} ~ '^[A-Z]{3}$'`;
/**
 * rc7 provenance of a row normalised from an upload: which upload and row it came from, the mapping template used
 * and who uploaded it. Null for rows from other sources (seed, recorded chain data). Never changes (trigger, 0021).
 */
const fromUpload = () => ({
  uploadId: uuid("upload_id"), sourceRow: integer("source_row"), mappingTemplateId: uuid("mapping_template_id"),
  mappingTemplateVersion: integer("mapping_template_version"), uploadedBy: text("uploaded_by").references(() => users.id),
});

/** Global, read-only reference data (not tenant data). */
export const networkConfig = pgTable("network_config", {
  network: text("network").primaryKey(),
  displayName: text("display_name").notNull(),
  confirmationsRequired: integer("confirmations_required").notNull(),
  enabled: boolean("enabled").notNull().default(false),
}, (t) => [check("network_config_conf_chk", sql`${t.confirmationsRequired} between 1 and 10000`)]);

/** v4 (B134, 0137): an organisation's own confirmation depth per network. Only ever raises network_config's minimum. */
export const orgNetworkDepth = pgTable("org_network_depth", {
  orgId: org(),
  network: text("network").notNull().references(() => networkConfig.network),
  confirmationsRequired: integer("confirmations_required").notNull(),
  revision: integer("revision").notNull().default(1),
  updatedByUserId: text("updated_by_user_id").notNull().references(() => users.id),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [primaryKey({ name: "org_network_depth_pk", columns: [t.orgId, t.network] }), check("org_network_depth_conf_chk", sql`${t.confirmationsRequired} between 1 and 10000`)]);

export const tokenConfig = pgTable("token_config", {
  network: text("network").notNull().references(() => networkConfig.network),
  contract: text("contract").notNull(),
  symbol: text("symbol").notNull(),
  decimals: integer("decimals").notNull(),
  /** v4 M4 (0118): only a sample company sees this row (row-level security). */
  sampleOnly: boolean("sample_only").notNull().default(false),
}, (t) => [primaryKey({ columns: [t.network, t.contract] }), check("token_config_dec_chk", sql`${t.decimals} between 0 and 36`)]);

/** A provider's merchants grant it read access: 'aggregates' (default, implicit) or 'full'. */
export const providerGrants = pgTable("provider_grants", {
  merchantOrgId: uuid("merchant_org_id").notNull().references(() => organizations.id),
  providerOrgId: uuid("provider_org_id").notNull().references(() => organizations.id),
  scope: text("scope").notNull(),
  grantedBy: text("granted_by").notNull().references(() => users.id),
  grantedAt: ts("granted_at").notNull().defaultNow(),
  revokedAt: ts("revoked_at"),
}, (t) => [
  primaryKey({ columns: [t.merchantOrgId, t.providerOrgId] }),
  check("provider_grants_scope_chk", sql`${t.scope} in ('aggregates','full')`),
]);

export const merchantEntities = pgTable("merchant_entities", {
  orgId: org(), id: text("id").notNull(),
  name: text("name").notNull(),
  functionalCurrency: text("functional_currency").notNull(),
  ledger: text("ledger").notNull(),
  timezone: text("timezone").notNull(),
  /** rc6 phase 6: the entity's fixed UTC offset (the engine's merchant day) [ASSUMPTION: no daylight saving]. */
  utcOffsetMinutes: integer("utc_offset_minutes").notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  check("merchant_entities_cur_chk", CUR(t.functionalCurrency)),
  check("merchant_entities_ledger_chk", sql`${t.ledger} in ('xero','quickbooks','none')`),
]);

export const BANK_ACCOUNT_STATUSES = ["active", "closed"] as const;

/**
 * v1: a bank account of an entity (drizzle/0039). Only a MASKED identifier is stored (the last four characters of the
 * account number or IBAN); the full number is never stored, encrypted or otherwise. The account's currency may differ
 * from the entity's functional currency (a Singapore company's USD account). Created and closed only through the
 * provisioning path (`npm run control:admin -- add-bank-account`, schema owner); the app reads it. A statement upload
 * names its account; its lines must be in the account's currency (service and database).
 */
export const bankAccounts = pgTable("bank_accounts", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(),
  entityId: text("entity_id").notNull(),
  currency: text("currency").notNull(),
  displayName: text("display_name").notNull(),
  /** Last four characters of the account number / IBAN, upper case. Never the full identifier. */
  accountLast4: text("account_last4").notNull(),
  bankName: text("bank_name").notNull(),
  bic: text("bic"),
  status: text("status").notNull().default("active"),
  /** The person who created it; null when an operator created it with the admin CLI (the audit event says so). */
  createdBy: text("created_by").references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  closedAt: ts("closed_at"),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.entityId], foreignColumns: [merchantEntities.orgId, merchantEntities.id], name: "bank_accounts_entity_fk" }),
  uniqueIndex("bank_accounts_name_uq").on(t.orgId, t.entityId, t.displayName),
  check("bank_accounts_cur_chk", CUR(t.currency)),
  check("bank_accounts_last4_chk", sql`${t.accountLast4} ~ '^[A-Z0-9]{4}$'`),
  check("bank_accounts_name_chk", sql`length(${t.displayName}) between 1 and 120`),
  check("bank_accounts_bank_chk", sql`length(${t.bankName}) between 1 and 120`),
  check("bank_accounts_bic_chk", sql`${t.bic} is null or ${t.bic} ~ '^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$'`),
  check("bank_accounts_status_chk", sql`${t.status} in ('active','closed') and (${t.status} = 'closed') = (${t.closedAt} is not null)`),
]);

/**
 * v3 Step 10 (drizzle/0114, B41): the receiving wallets an entity watches. Read-only for the app role; written by an
 * unscoped Admin through prov_add_entity_wallet / prov_remove_entity_wallet. Ethereum addresses lowercase, Tron base58.
 */
export const entityWallets = pgTable("entity_wallets", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(),
  entityId: text("entity_id").notNull(),
  network: text("network").notNull(),
  address: text("address").notNull(),
  label: text("label").notNull(),
  status: text("status").notNull().default("active"),
  createdBy: text("created_by").references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  removedAt: ts("removed_at"),
}, (t) => [primaryKey({ columns: [t.orgId, t.id] })]);

/**
 * Per-entity policy. rc7 founder decision: band = the LARGER of 0.5% or a fixed amount per currency (SGD 5.00,
 * USD 5.00, AED 20.00); the code sets the per-currency amount when an entity is created. Editable by an Admin.
 */
export const merchantPolicy = pgTable("merchant_policy", {
  orgId: org(), entityId: text("entity_id").notNull(),
  toleranceBps: integer("tolerance_bps").notNull().default(50),
  toleranceAbsMinor: money("tolerance_abs_minor").notNull().default(sql`500`),
  toleranceCombine: text("tolerance_combine").notNull().default("larger"),
  writeoffThresholdMinor: money("writeoff_threshold_minor").notNull().default(sql`500`),
  approverRoles: jsonb("approver_roles").notNull().default(["approver"]),
  /** rc5 open decision: an imported (csv_import) bank line never makes settlement verified unless this is on. */
  allowImportedBankLinesAsVerified: boolean("allow_imported_bank_lines_as_verified").notNull().default(false),
  senderFeeBoundBaseUnits: baseUnits("sender_fee_bound_base_units").notNull().default(sql`2000000`),
  /** v4 M2 (B108, migration 0127): exception age targets in days, 1 to 90. Never an engine input. */
  ageTargetUnderpaymentDays: integer("age_target_underpayment_days").notNull().default(3),
  ageTargetUnidentifiedDays: integer("age_target_unidentified_days").notNull().default(5),
  ageTargetOtherDays: integer("age_target_other_days").notNull().default(3),
  revision: integer("revision").notNull().default(1),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.entityId] }),
  foreignKey({ columns: [t.orgId, t.entityId], foreignColumns: [merchantEntities.orgId, merchantEntities.id], name: "merchant_policy_entity_fk" }),
  check("merchant_policy_bps_chk", sql`${t.toleranceBps} between 0 and 1000`),
  check("merchant_policy_abs_chk", sql`${t.toleranceAbsMinor} >= 0`),
  check("merchant_policy_combine_chk", sql`${t.toleranceCombine} in ('smaller', 'larger')`),
  check("merchant_policy_age_targets_chk", sql`${t.ageTargetUnderpaymentDays} between 1 and 90 AND ${t.ageTargetUnidentifiedDays} between 1 and 90 AND ${t.ageTargetOtherDays} between 1 and 90`),
]);

export const invoices = pgTable("invoices", {
  orgId: org(), orderId: text("order_id").notNull(),
  entityId: text("entity_id").notNull(),
  /** Fiat price in minor units; NULL for a token-priced invoice (v1, migration 0040: exactly one pricing mode). */
  amountMinor: money("amount_minor"),
  /** For a token-priced invoice: the currency it is accounted in (the entity's); otherwise the invoice currency. */
  currency: text("currency").notNull(),
  status: text("status").notNull(),
  issuedAt: ts("issued_at").notNull(),
  /** v1: a token price, a configured (network, contract) and base units. Immutable once written (0040 trigger). */
  priceNetwork: text("price_network"), priceTokenContract: text("price_token_contract"), priceTokenAmount: baseUnits("price_token_amount"),
  /** v4 M3b (0134, B129): the due date the orders file gives (YYYY-MM-DD); NULL when it gives none (never guessed). */
  dueOn: date("due_on"),
  /** v4 M3b (0135, B131): the customer the orders file names; NULL when it names none. Sealed copy in customerEnc (field encryption). */
  customer: text("customer"), customerEnc: text("customer_enc"),
  ...fromUpload(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.orderId] }),
  foreignKey({ columns: [t.orgId, t.entityId], foreignColumns: [merchantEntities.orgId, merchantEntities.id], name: "invoices_entity_fk" }),
  foreignKey({ columns: [t.priceNetwork, t.priceTokenContract], foreignColumns: [tokenConfig.network, tokenConfig.contract], name: "invoices_price_token_fk" }),
  check("invoices_pricing_mode_chk", sql`(${t.amountMinor} is not null and ${t.priceNetwork} is null and ${t.priceTokenContract} is null and ${t.priceTokenAmount} is null)
    or (${t.amountMinor} is null and ${t.priceNetwork} is not null and ${t.priceTokenContract} is not null and ${t.priceTokenAmount} is not null and ${t.priceTokenAmount} > 0)`),
  check("invoices_amount_chk", sql`${t.amountMinor} > 0`), check("invoices_cur_chk", CUR(t.currency)),
  check("invoices_status_chk", sql`${t.status} in ('open','part_paid','paid','closed_with_difference','overpaid','void')`),
]);

export const merchantQuotes = pgTable("merchant_quotes", {
  orgId: org(), quoteId: text("quote_id").notNull(),
  orderId: text("order_id").notNull(),
  network: text("network").notNull(), tokenContract: text("token_contract").notNull(),
  // rc7: a quote's terms may be missing from an uploaded provider export (NULL = not in the file; never derived)
  quotedBaseUnits: baseUnits("quoted_base_units"),
  rate: rate("rate"), rateSource: text("rate_source"), rateAt: ts("rate_at"),
  createdAt: ts("created_at"), expiresAt: ts("expires_at"),
  depositAddress: text("deposit_address").notNull(),
  /** v1 Phase 5.3 (expand, 0084, was 0072): the address sealed with the organisation's data key, and its blind index. */
  depositAddressEnc: text("deposit_address_enc"), depositAddressBidx: text("deposit_address_bidx"),
  ...fromUpload(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.quoteId] }),
  foreignKey({ columns: [t.orgId, t.orderId], foreignColumns: [invoices.orgId, invoices.orderId], name: "merchant_quotes_invoice_fk" }),
  foreignKey({ columns: [t.network, t.tokenContract], foreignColumns: [tokenConfig.network, tokenConfig.contract], name: "merchant_quotes_token_fk" }),
  check("merchant_quotes_window_chk", sql`${t.expiresAt} > ${t.createdAt}`),
  uniqueIndex("merchant_quotes_deposit_uq").on(t.orgId, t.network, t.depositAddress),
]);

export const paymentLinks = pgTable("payment_links", {
  orgId: org(), linkId: text("link_id").notNull(),
  orderId: text("order_id").notNull(), kind: text("kind").notNull(),
  network: text("network").notNull(), depositAddress: text("deposit_address").notNull(),
  depositAddressEnc: text("deposit_address_enc"), depositAddressBidx: text("deposit_address_bidx"), // v1 Phase 5.3 (0084, was 0072)
  requestedMinor: money("requested_minor"), // rc7: NULL when the quote's rate is not in the uploaded file
  // rc6 phase 6: what the engine needs of a link (its quote, token, amount and own validity window)
  quoteId: text("quote_id"), tokenContract: text("token_contract"), requestedBaseUnits: baseUnits("requested_base_units"),
  createdAt: ts("created_at"), expiresAt: ts("expires_at"),
  ...fromUpload(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.linkId] }),
  foreignKey({ columns: [t.orgId, t.orderId], foreignColumns: [invoices.orgId, invoices.orderId], name: "payment_links_invoice_fk" }),
  check("payment_links_kind_chk", sql`${t.kind} in ('full','balance')`),
  uniqueIndex("payment_links_deposit_uq").on(t.orgId, t.network, t.depositAddress),
]);

/** On-chain facts, read-only. Sender/receiver addresses are recorded as facts, never judged. */
export const chainTransfers = pgTable("chain_transfers", {
  orgId: org(), network: text("network").notNull(), txHash: text("tx_hash").notNull(), logIndex: integer("log_index").notNull(),
  tokenContract: text("token_contract").notNull(),
  fromAddress: text("from_address").notNull(), toAddress: text("to_address").notNull(),
  // v1 Phase 5.3 (0084, was 0072): both addresses sealed, with blind indexes
  fromAddressEnc: text("from_address_enc"), fromAddressBidx: text("from_address_bidx"), toAddressEnc: text("to_address_enc"), toAddressBidx: text("to_address_bidx"),
  priorHopsEnc: text("prior_hops_enc"),
  amountBaseUnits: baseUnits("amount_base_units").notNull(), decimals: integer("decimals").notNull(),
  block: bigint("block", { mode: "number" }).notNull(), blockTime: ts("block_time").notNull(),
  confirmations: integer("confirmations").notNull(), finalised: boolean("finalised").notNull(),
  source: text("source").notNull(),
  observedAt: ts("observed_at").notNull().defaultNow(),
  entityId: text("entity_id"), claimedSymbol: text("claimed_symbol"), priorHops: jsonb("prior_hops"),
  ...fromUpload(),
  // rc7 phase 2: where a chain_client fact was read (host only, never a key), when, and the block's hash
  evidenceSource: text("evidence_source"), evidenceHost: text("evidence_host"), evidenceEndpoint: text("evidence_endpoint"),
  fetchedAt: ts("fetched_at"), blockHash: text("block_hash"),
  // ledger-grade (0090): how many independent sources agreed (1 or 2; null = before 0090, shown as 1), the second
  // source (host only), and the finality policy applied ('finalized_checkpoint' | 'solidified' | 'depth')
  sourceCount: integer("source_count"), secondEvidenceSource: text("second_evidence_source"), secondEvidenceHost: text("second_evidence_host"), finalityRule: text("finality_rule"),
}, (t) => [
  check("chain_transfers_source_count_chk", sql`${t.sourceCount} is null or ${t.sourceCount} between 1 and 2`),
  check("chain_transfers_second_source_chk", sql`(${t.secondEvidenceHost} is null or ${t.sourceCount} = 2) and (${t.secondEvidenceHost} is null) = (${t.secondEvidenceSource} is null)`),
  check("chain_transfers_finality_rule_chk", sql`${t.finalityRule} is null or ${t.finalityRule} in ('finalized_checkpoint','solidified','depth')`),
  // rc7: the source is part of the key, so a provider's claim and the chain's fact about one transfer are two rows
  primaryKey({ columns: [t.orgId, t.network, t.txHash, t.logIndex, t.source] }),
  check("chain_transfers_evidence_chk", sql`${t.source} <> 'chain_client' or (${t.evidenceSource} is not null and ${t.evidenceHost} is not null and ${t.evidenceEndpoint} is not null and ${t.fetchedAt} is not null)`),
  check("chain_transfers_amount_chk", sql`${t.amountBaseUnits} > 0`),
  // rc7: 'provider_export' = a transfer a provider's file CLAIMS (by tx hash); never finalised by the file (trigger, 0021)
  check("chain_transfers_source_chk", sql`${t.source} in ('recorded_fixture','chain_client','seed_fictional','provider_export')`),
  index("chain_transfers_to_idx").on(t.orgId, t.network, t.toAddress),
]);

export const providerPaymentRecords = pgTable("provider_payment_records", {
  orgId: org(), providerPaymentId: text("provider_payment_id").notNull(),
  quoteId: text("quote_id"), linkId: text("link_id"),
  statusClaim: text("status_claim").notNull(),
  receivedBaseUnits: baseUnits("received_base_units"),
  creditedMinor: money("credited_minor"), creditedCurrency: text("credited_currency"),
  executedRate: rate("executed_rate"), feeMinor: money("fee_minor"),
  batchId: text("batch_id"),
  importId: uuid("import_id"),
  record: jsonb("record").notNull(),
  ...fromUpload(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.providerPaymentId] }),
  check("provider_payment_records_claim_chk", sql`${t.statusClaim} in ('paid','underpaid','overpaid','held_for_review','re_quoted','partially_paid','refunded','pending','failed')`),
  check("provider_payment_records_ref_chk", sql`${t.quoteId} is not null or ${t.linkId} is not null`),
]);

export const settlementBatches = pgTable("settlement_batches", {
  orgId: org(), batchId: text("batch_id").notNull(),
  dayStart: ts("day_start").notNull(), dayEnd: ts("day_end").notNull(), dayTimezone: text("day_timezone").notNull(),
  currency: text("currency").notNull(), targetBankAccount: text("target_bank_account").notNull(),
  grossMinor: money("gross_minor").notNull(), feesMinor: money("fees_minor").notNull(),
  refundsMinor: money("refunds_minor").notNull(), netMinor: money("net_minor").notNull(),
  entityId: text("entity_id"), dayUtcOffsetMinutes: integer("day_utc_offset_minutes").notNull().default(0),
  ...fromUpload(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.batchId] }),
  check("settlement_batches_arith_chk", sql`${t.grossMinor} - ${t.feesMinor} - ${t.refundsMinor} = ${t.netMinor}`),
  check("settlement_batches_cur_chk", CUR(t.currency)),
]);

export const settlementBatchLines = pgTable("settlement_batch_lines", {
  orgId: org(), batchId: text("batch_id").notNull(), lineNo: integer("line_no").notNull(),
  kind: text("kind").notNull(), ref: text("ref").notNull(), amountMinor: money("amount_minor").notNull(),
  orderId: text("order_id"),
  ...fromUpload(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.batchId, t.lineNo] }),
  foreignKey({ columns: [t.orgId, t.batchId], foreignColumns: [settlementBatches.orgId, settlementBatches.batchId], name: "settlement_batch_lines_batch_fk" }),
  check("settlement_batch_lines_kind_chk", sql`${t.kind} in ('payment','refund')`),
]);

/**
 * v1 (migration 0041, approval-only draft): one row of a per-payment settlement file: the provider says this payment
 * (by its payment ID) settled in this batch with this gross, fee and net. Only from a confirmed settlement_payments
 * upload; insert-only; one batch per payment.
 */
export const settlementPaymentLines = pgTable("settlement_payment_lines", {
  orgId: org(), entityId: text("entity_id").notNull(), providerPaymentId: text("provider_payment_id").notNull(), batchId: text("batch_id").notNull(),
  orderId: text("order_id"), currency: text("currency").notNull(),
  grossMinor: money("gross_minor").notNull(), feeMinor: money("fee_minor").notNull(), netMinor: money("net_minor").notNull(),
  settlementDate: text("settlement_date"),
  /**
   * v1 #174 (migration 0046): 'payment' (as before) or 'refund'. A refund row names the original payment
   * (providerPaymentId) and its own refundId; it carries the money returned as a negative gross and net, fee 0.
   */
  kind: text("kind").$type<"payment" | "refund">().notNull().default("payment"), refundId: text("refund_id"),
  /** Generated: the payment ID for a payment row, 'refund:' + the refund ID for a refund row (the primary key). */
  lineKey: text("line_key").notNull().generatedAlwaysAs(sql`CASE WHEN kind = 'refund' THEN 'refund:' || refund_id ELSE provider_payment_id END`),
  uploadId: uuid("upload_id").notNull(), sourceRow: integer("source_row").notNull(), mappingTemplateId: uuid("mapping_template_id"),
  mappingTemplateVersion: integer("mapping_template_version"), uploadedBy: text("uploaded_by").notNull().references(() => users.id),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.lineKey] }),
  foreignKey({ columns: [t.orgId, t.entityId], foreignColumns: [merchantEntities.orgId, merchantEntities.id], name: "settlement_payment_lines_entity_fk" }),
  foreignKey({ columns: [t.orgId, t.batchId], foreignColumns: [settlementBatches.orgId, settlementBatches.batchId], name: "settlement_payment_lines_batch_fk" }),
  check("settlement_payment_lines_cur_chk", CUR(t.currency)),
  check("settlement_payment_lines_kind_chk", sql`(${t.kind} = 'payment' and ${t.refundId} is null) or (${t.kind} = 'refund' and ${t.refundId} is not null and length(${t.refundId}) between 1 and 128)`),
  check("settlement_payment_lines_arith_chk", sql`(${t.kind} = 'payment' and ${t.grossMinor} >= 0 and ${t.feeMinor} >= 0 and ${t.grossMinor} - ${t.feeMinor} = ${t.netMinor})
    or (${t.kind} = 'refund' and ${t.grossMinor} < 0 and ${t.feeMinor} = 0 and ${t.netMinor} = ${t.grossMinor})`),
  index("settlement_payment_lines_payment_idx").on(t.orgId, t.providerPaymentId),
]);

/** Bank lines: 'bank_feed' or 'csv_import' (imported, not bank-authenticated) with provenance. */
export const bankLines = pgTable("bank_lines", {
  orgId: org(), lineId: text("line_id").notNull(),
  account: text("account").notNull(), currency: text("currency").notNull(), valueDate: text("value_date").notNull(),
  amountMinor: money("amount_minor").notNull(), description: text("description").notNull(),
  source: text("source").notNull(), importId: uuid("import_id"),
  entityId: text("entity_id"), provenance: text("provenance"),
  /** v1: the entity's bank account the line belongs to (null on rows from before 0039 and on seed / rc5 CSV lines). */
  bankAccountId: uuid("bank_account_id"),
  /**
   * ledger-grade (drizzle/0089): what a structured statement names for reference-first matching, kept apart from the
   * free-text description: the payer's end-to-end id and the structured remittance reference ("; " between several).
   * Null on every other line. Evidence for matching only: the amount must still agree.
   */
  endToEndId: text("end_to_end_id"), remittanceRef: text("remittance_ref"),
  ...fromUpload(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.lineId] }),
  foreignKey({ columns: [t.orgId, t.bankAccountId], foreignColumns: [bankAccounts.orgId, bankAccounts.id], name: "bank_lines_bank_account_fk" }),
  // rc7: 'file_import' = a line from an uploaded statement (CSV, XLSX, MT940, camt.053): imported, not bank-authenticated
  check("bank_lines_source_chk", sql`${t.source} in ('bank_feed','csv_import','seed_fictional','file_import')`),
  check("bank_lines_import_chk", sql`${t.source} <> 'csv_import' or ${t.importId} is not null`),
  check("bank_lines_upload_chk", sql`${t.source} <> 'file_import' or ${t.uploadId} is not null`),
  check("bank_lines_date_chk", sql`${t.valueDate} ~ '^\\d{4}-\\d{2}-\\d{2}$'`),
  check("bank_lines_end_to_end_chk", sql`${t.endToEndId} is null or length(${t.endToEndId}) between 1 and 500`),
  check("bank_lines_remittance_ref_chk", sql`${t.remittanceRef} is null or length(${t.remittanceRef}) between 1 and 500`),
]);

/**
 * v1 founder decision 9 (drizzle/0044): recorded fiat rates, "base/quote" = quote units per 1 base (USD/SGD 1.3500).
 * Append-only, forced RLS; recorded only by the provisioning path (`npm run control:admin -- record-rate`, owner). A
 * rate shows an other-currency amount in the entity's currency and values revaluation proposals; it never makes a tie.
 */
export const fiatRates = pgTable("fiat_rates", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(),
  baseCurrency: text("base_currency").notNull(), quoteCurrency: text("quote_currency").notNull(), rate: rate("rate").notNull(),
  asOf: ts("as_of").notNull(), sourceLabel: text("source_label").notNull(),
  /** A user id, or "admin-cli" when an operator recorded it with the admin CLI. */
  recordedBy: text("recorded_by").notNull(), recordedAt: ts("recorded_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  uniqueIndex("fiat_rates_point_uq").on(t.orgId, t.baseCurrency, t.quoteCurrency, t.asOf, t.sourceLabel),
  check("fiat_rates_cur_chk", sql`${t.baseCurrency} ~ '^[A-Z]{3}$' and ${t.quoteCurrency} ~ '^[A-Z]{3}$' and ${t.baseCurrency} <> ${t.quoteCurrency}`),
  check("fiat_rates_rate_chk", sql`${t.rate} > 0`),
  check("fiat_rates_source_chk", sql`length(${t.sourceLabel}) between 1 and 120`),
  check("fiat_rates_by_chk", sql`length(${t.recordedBy}) between 1 and 200`),
]);

export const fxRates = pgTable("fx_rates", {
  orgId: org(), pair: text("pair").notNull(), rate: rate("rate").notNull(), source: text("source").notNull(), observedAt: ts("observed_at").notNull(),
  entityId: text("entity_id"),
}, (t) => [primaryKey({ columns: [t.orgId, t.pair, t.source, t.observedAt] }), check("fx_rates_pair_chk", sql`${t.pair} ~ '^[A-Z]{3,4}/[A-Z]{3}$'`)]);

/** rc6 phase 6: facts about an address (registered, intermediate, exchange hot wallet). Recorded, never judged. */
export const addressFacts = pgTable("address_facts", {
  orgId: org(), network: text("network").notNull(), address: text("address").notNull(), fact: text("fact").notNull(),
  addressEnc: text("address_enc"), addressBidx: text("address_bidx"), // v1 Phase 5.3 (0084, was 0072)
}, (t) => [
  primaryKey({ columns: [t.orgId, t.network, t.address, t.fact] }),
  check("address_facts_fact_chk", sql`${t.fact} in ('registered_wallet','intermediate_wallet','exchange_hot_wallet','unknown')`),
]);

/** One per payment (invoice): five linked parts, never merged into one status. */
export const matchRecords = pgTable("match_records", {
  orgId: org(), orderId: text("order_id").notNull(),
  decision: text("decision").notNull(), decidingStep: integer("deciding_step").notNull(), ruleId: text("rule_id").notNull(),
  chain: jsonb("chain").notNull(), provider: jsonb("provider").notNull(), bank: jsonb("bank").notNull(),
  ledger: jsonb("ledger").notNull(), explanation: jsonb("explanation").notNull(),
  engineVersion: text("engine_version").notNull(), inputSha256: text("input_sha256").notNull(),
  computedAt: ts("computed_at").notNull().defaultNow(),
  /** v1 Phase 0.5 (migration 0042): the bank evidence level, apart from the decision ('bank_authenticated' is reserved and refused). */
  bankEvidence: text("bank_evidence").$type<"none" | "imported_two_person_confirmed">().notNull().default("none"),
  settled: boolean("settled").notNull().default(false),
  /** v1 phase 3 (0079, was 0064): sha-256 of the stored decision's content (everything above but the input hash and time). */
  contentSha256: text("content_sha256"),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.orderId] }),
  foreignKey({ columns: [t.orgId, t.orderId], foreignColumns: [invoices.orgId, invoices.orderId], name: "match_records_invoice_fk" }),
  check("match_records_bank_evidence_chk", sql`${t.bankEvidence} in ('none','imported_two_person_confirmed')`),
  check("match_records_settled_chk", sql`not ${t.settled} or ${t.bankEvidence} <> 'none'`),
  check("match_records_decision_chk", sql`${t.decision} in ('matched','matched_with_difference','suggested_for_review','exception')`),
  check("match_records_step_chk", sql`${t.decidingStep} between 1 and 5`),
]);

export const DIFFERENCE_TYPES = ["sender_side_fee", "underpayment", "overpayment", "requote_after_expiry", "rate_difference", "provider_fee",
  "refund_netted", "timing_prior_batch", "timing_next_batch", "held_by_provider", "partial_payment_open", "unexplained",
  // v1 (migration 0040): token-priced invoices
  "price_token_mismatch", "price_token_amount"] as const;

export const differences = pgTable("differences", {
  orgId: org(), id: text("id").notNull(), orderId: text("order_id").notNull(),
  type: text("type").notNull(), amountMinor: money("amount_minor").notNull(), currency: text("currency").notNull(),
  reason: text("reason").notNull(), ruleId: text("rule_id").notNull(),
  /**
   * v1 phase 0 (migration 0034): the run and rule-set version that produced the row. Every new row is written by a run
   * ('run'); older rows were backfilled ('backfill_derived', or 'backfill_unknown' with rule set 'legacy:unknown').
   * The run foreign keys (deferred to commit inside a run only) are in the migration.
   */
  runId: uuid("run_id"), ruleSetVersion: text("rule_set_version").notNull(),
  stampSource: text("stamp_source").$type<"run" | "backfill_derived" | "backfill_unknown">().notNull(),
  /** Set once, by the run that re-decided the payment; the row is kept (evidence and audit views) and never counted again. */
  supersededAt: ts("superseded_at"), supersededByRunId: uuid("superseded_by_run_id"),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.orderId], foreignColumns: [invoices.orgId, invoices.orderId], name: "differences_invoice_fk" }),
  check("differences_superseded_chk", sql`${t.supersededByRunId} is null or ${t.supersededAt} is not null`),
  check("differences_type_chk", sql.raw(`type in (${DIFFERENCE_TYPES.map((x) => `'${x}'`).join(",")})`)),
  check("differences_reason_chk", sql`length(${t.reason}) between 3 and 1000`),
]);

/** Exceptions of the merchant product: every one has an owner, a plain-English reason and a next step. */
export const reconExceptions = pgTable("recon_exceptions", {
  orgId: org(), id: text("id").notNull(), orderId: text("order_id"),
  ownerRole: text("owner_role").notNull(), ownerUserId: text("owner_user_id").references(() => users.id),
  reason: text("reason").notNull(), nextStep: text("next_step").notNull(),
  status: text("status").notNull().default("open"), openedAt: ts("opened_at").notNull(), closedAt: ts("closed_at"),
  /** v1 (drizzle/0053): the entity whose run opened it (null only on rows from before 0053 without a payment). */
  entityId: text("entity_id"),
  /** v4 M2 (drizzle/0146, B236): the rule the run raised it under, kept when it closes; null on rows from before 0146. */
  exceptionRuleId: text("exception_rule_id"),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.entityId], foreignColumns: [merchantEntities.orgId, merchantEntities.id], name: "recon_exceptions_entity_fk" }),
  check("recon_exceptions_rule_chk", sql`${t.exceptionRuleId} is null or length(${t.exceptionRuleId}) between 3 and 120`),
  check("recon_exceptions_status_chk", sql`${t.status} in ('open','in_review','resolved')`),
  check("recon_exceptions_text_chk", sql`length(${t.reason}) >= 3 and length(${t.nextStep}) >= 3 and length(${t.ownerRole}) >= 3`),
]);

/** Write-offs use the rc5 two-person flow: approval_requests (subject_kind 'merchant_writeoff') + decision triggers. */
export const writeoffProposals = pgTable("writeoff_proposals", {
  orgId: org(), id: text("id").notNull(), orderId: text("order_id").notNull(),
  amountMinor: money("amount_minor").notNull(), currency: text("currency").notNull(),
  differenceIds: jsonb("difference_ids").notNull(),
  preparedBy: text("prepared_by").references(() => users.id),
  approvalRequestId: uuid("approval_request_id"),
  status: text("status").notNull().default("proposed"),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.orderId], foreignColumns: [invoices.orgId, invoices.orderId], name: "writeoff_proposals_invoice_fk" }),
  check("writeoff_proposals_amount_chk", sql`${t.amountMinor} > 0`),
  check("writeoff_proposals_status_chk", sql`${t.status} in ('proposed','awaiting_approval','approved','rejected','superseded')`),
]);

/** Merchant journal proposals (Accounting Bridge extension). Posting rules are PENDING the founder's sign-off. */
export const merchantJournalProposals = pgTable("merchant_journal_proposals", {
  orgId: org(), id: text("id").notNull(), entityId: text("entity_id").notNull(),
  pattern: text("pattern").notNull(), lines: jsonb("lines").notNull(), currency: text("currency").notNull(),
  evidenceRefs: jsonb("evidence_refs").notNull(),
  status: text("status").notNull().default("proposed"), postingRuleStatus: text("posting_rule_status").notNull().default("pending_sign_off"),
  /** v1 phase 3 (0079, was 0064): sha-256 of entity, pattern, lines, currency and evidence. */
  contentSha256: text("content_sha256"),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  check("merchant_journal_status_chk", sql`${t.status} in ('proposed','approved','exported','rejected','superseded')`),
  check("merchant_journal_rule_chk", sql`${t.postingRuleStatus} = 'pending_sign_off'`),
]);

/**
 * rc7 phase 2: every chain read the verify step made for an entity (append-only): a deposit address (listing) or a
 * transaction hash. `unavailable` reads feed ReconcileInput.chainUnavailable until a later read of the same target
 * succeeds. Host and endpoint only, never a key or a URL.
 */
export const chainReads = pgTable("chain_reads", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(), entityId: text("entity_id").notNull(),
  network: text("network").notNull(), address: text("address"), txHash: text("tx_hash"),
  addressEnc: text("address_enc"), addressBidx: text("address_bidx"), // v1 Phase 5.3 (0084, was 0072)
  status: text("status").notNull(), reason: text("reason"), source: text("source").notNull(),
  host: text("host"), endpoint: text("endpoint"), transfers: integer("transfers").notNull().default(0), at: ts("at").notNull(),
  // ledger-grade (0090): sources that answered this read (1 or 2) and the second one's host (never a key)
  sourceCount: integer("source_count"), secondHost: text("second_host"),
  // v3 (0112): issuer freeze reads are chain reads too (purpose issuer_freeze, the token asked and the answer)
  purpose: text("purpose").notNull().default("transfers"), tokenContract: text("token_contract"), freezeStatus: text("freeze_status"),
}, (t) => [
  check("chain_reads_source_count_chk", sql`${t.sourceCount} is null or ${t.sourceCount} between 1 and 2`),
  // v1: partitioned by month on `at` (drizzle/0036, hand-written: drizzle-kit does not model partitions), so the key
  // carries `at`; RLS policies in drizzle/0037
  primaryKey({ columns: [t.orgId, t.id, t.at] }),
  foreignKey({ columns: [t.orgId, t.entityId], foreignColumns: [merchantEntities.orgId, merchantEntities.id], name: "chain_reads_entity_fk" }),
  check("chain_reads_target_chk", sql`(${t.address} is null) <> (${t.txHash} is null)`),
  check("chain_reads_status_chk", sql`${t.status} in ('ok','unavailable','not_found','failed_transaction','reorged','conflicting')`), // v1 0071 (was 0061): + conflicting
  index("chain_reads_entity_idx").on(t.orgId, t.entityId, t.at, t.id),
  index("chain_reads_unavailable_idx").on(t.orgId, t.entityId, t.at).where(sql`${t.status} = 'unavailable'`),
]);

/** Optional "minutes spent today" log for the pilot's time-saved measurement. */
export const pilotTimeLog = pgTable("pilot_time_log", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(), userId: text("user_id").notNull().references(() => users.id),
  day: text("day").notNull(), minutes: integer("minutes").notNull(), note: text("note"),
}, (t) => [primaryKey({ columns: [t.orgId, t.id] }), check("pilot_time_log_min_chk", sql`${t.minutes} between 0 and 1440`)]);

/** Reviewer marks of sampled matches (pilot metric: wrong matches in a reviewed sample). */
export const matchReviews = pgTable("match_reviews", {
  orgId: org(), orderId: text("order_id").notNull(), reviewerUserId: text("reviewer_user_id").notNull().references(() => users.id),
  verdict: text("verdict").notNull(), note: text("note"), reviewedAt: ts("reviewed_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.orderId, t.reviewerUserId] }),
  check("match_reviews_verdict_chk", sql`${t.verdict} in ('correct','wrong')`),
]);

/**
 * rc6 phase 7: notes and attached evidence on a merchant exception (append-only). An attachment is a description and
 * a reference given by a person: it is recorded as "attached by a person", never as independent evidence, and no
 * file is stored.
 */
export const reconExceptionNotes = pgTable("recon_exception_notes", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(),
  exceptionId: text("exception_id").notNull(),
  kind: text("kind").notNull(),
  body: text("body").notNull(),
  reference: text("reference"),
  authorUserId: text("author_user_id").notNull().references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  foreignKey({ columns: [t.orgId, t.exceptionId], foreignColumns: [reconExceptions.orgId, reconExceptions.id], name: "recon_exception_notes_exception_fk" }),
  check("recon_exception_notes_kind_chk", sql`${t.kind} in ('note','evidence')`),
  check("recon_exception_notes_body_chk", sql`length(${t.body}) between 1 and 2000`),
  check("recon_exception_notes_ref_chk", sql`${t.reference} is null or length(${t.reference}) between 1 and 120`),
  index("recon_exception_notes_exception_idx").on(t.orgId, t.exceptionId),
]);

/**
 * rc6 phase 8: a provider's onboarding of one of its merchants, kept in the PROVIDER's tenancy (org_id = the
 * provider). "Connect exports" is a column-mapping config (JSON, validated against the provider-export adapter's
 * mapping schema); nothing connects to anything live. Policy defaults are only a proposal: the merchant's own Admin
 * sets the matching policy.
 */
export const merchantOnboarding = pgTable("merchant_onboarding", {
  orgId: org(), merchantOrgId: uuid("merchant_org_id").notNull().references(() => organizations.id),
  columnMapping: jsonb("column_mapping"),
  policyDefaults: jsonb("policy_defaults"),
  revision: integer("revision").notNull().default(1),
  updatedBy: text("updated_by").notNull().references(() => users.id),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.orgId, t.merchantOrgId] })]);

/** An invitation record (no email is sent): an operator accepts it with `admin.ts accept-invitation <id>`. */
export const merchantInvitations = pgTable("merchant_invitations", {
  orgId: org(), id: uuid("id").notNull().defaultRandom(),
  merchantOrgId: uuid("merchant_org_id").notNull().references(() => organizations.id),
  email: text("email").notNull(), role: text("role").notNull(),
  invitedBy: text("invited_by").notNull().references(() => users.id),
  status: text("status").notNull().default("pending"),
  createdAt: ts("created_at").notNull().defaultNow(), acceptedAt: ts("accepted_at"),
}, (t) => [
  primaryKey({ columns: [t.orgId, t.id] }),
  check("merchant_invitations_role_chk", sql`${t.role} in ('admin','payment_ops','finance','approver','viewer')`),
  check("merchant_invitations_status_chk", sql`${t.status} in ('pending','accepted','revoked')`),
  check("merchant_invitations_email_chk", sql`${t.email} ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' and length(${t.email}) <= 254`),
  uniqueIndex("merchant_invitations_pending_uq").on(t.orgId, t.merchantOrgId, t.email).where(sql`${t.status} = 'pending'`),
]);

/** v4 M1 (B239, 0147): a custodian's or exchange's movement, read from its transaction-history CSV (B238). Insert only. */
export const offchainTransfers = pgTable("offchain_transfers", {
  orgId: org(),
  entityId: text("entity_id").notNull(),
  kind: text("kind").notNull(),
  source: text("source").notNull(),
  externalId: text("external_id").notNull(),
  account: text("account").notNull(),
  direction: text("direction").notNull(),
  symbol: text("symbol").notNull(),
  decimals: integer("decimals").notNull(),
  amountBaseUnits: baseUnits("amount_base_units").notNull(),
  network: text("network"),
  txHash: text("tx_hash"),
  counterparty: text("counterparty"),
  occurredAt: ts("occurred_at").notNull(),
  raw: jsonb("raw").notNull(),
  importedBy: text("imported_by").notNull().references(() => users.id),
  importedAt: ts("imported_at").notNull().defaultNow(),
}, (t) => [
  primaryKey({ name: "offchain_transfers_pk", columns: [t.orgId, t.kind, t.source, t.externalId] }),
  foreignKey({ columns: [t.orgId, t.entityId], foreignColumns: [merchantEntities.orgId, merchantEntities.id], name: "offchain_transfers_entity_fk" }),
  index("offchain_transfers_entity_time_idx").on(t.orgId, t.entityId, t.occurredAt),
]);
