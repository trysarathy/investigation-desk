import "server-only";
import { RECEIPT_JOURNAL_PREFIX, receiptJournalId } from "@/lib/clearline/merchant/receipt-journal";
import { matchedReceipts } from "./receipts";
import { resultDigest, type ResultDigest } from "@/lib/clearline/exports/result-digest";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { reconcile } from "@/lib/clearline/merchant";
import { DRAFT_MARKING, draftCell, journalDraftCsv, plainAmount, type DraftJournal, type DraftTool } from "@/lib/clearline/exports/journal-drafts";
import { storeZip } from "@/lib/clearline/exports/zip";
import { NEEDS_A_RATE } from "@/lib/clearline/merchant/fiat-value";
import type { Tx } from "./db/client";
import * as t from "./db/schema";
import { openRows } from "./crypto/fields";
import { can } from "./authz";
import { serverAudit } from "./control";
import { MissingEntity, loadReconcileInput } from "./merchant-store";
import { listMerchantApprovals, memberNames, merchantShell, orgLabel, packData } from "./merchant-ui";
import { approvalsCsvRows, waitingApprovalsCsvRows, writeoffsToSubmitCsvRows } from "@/lib/clearline/merchant/approvals-view";
import { pageNow } from "./demo-build";
import { FIAT_DECIMALS } from "@/lib/clearline/merchant/config";
import type { FiatCurrency } from "@/lib/clearline/merchant/types";
import { exceptionQueue } from "./exception-queue";
import { invoicesList } from "./invoices";
import { walletsView } from "./wallets";
import { offchainLinesInScope } from "./offchain-transfers";
import { offchainCsvRows } from "@/lib/clearline/merchant/offchain-view";
import { workbenchCsvRows } from "@/lib/clearline/merchant/workbench-csv";
import { reconciliationWorkbench } from "./workbench";
import { integrationsView } from "./integrations";
import { syncLogCsvRows } from "@/lib/clearline/merchant/integrations-view";
import { walletCsvRows, type WalletTab } from "@/lib/clearline/merchant/wallets-view";
import { journalEntries } from "./journal";
import { JOURNAL_STATUS_LABEL, accountName, filterJournal, inJournalTab, type JournalFilter, type JournalTab } from "@/lib/clearline/merchant/journal-view";
import { INVOICE_STATE_LABEL, filterInvoices, inInvoiceTab, type InvoiceFilter, type InvoiceTab } from "@/lib/clearline/merchant/invoices-view";
import { AGE_BUCKETS, agingReport, issuedIn, reconciliationReport } from "@/lib/clearline/merchant/reports-view";
import { RULE_SET_VERSION, listRuns, runState } from "./runs";
import { runsCsvRows } from "@/lib/clearline/merchant/runs-view";
import { packIntegrity, sealPack } from "./integrity/pack";
import { monthEndPackModel } from "./month-end-pack";
import { certificateFiles } from "@/lib/clearline/exports/certificate";
import { monthEndChecks } from "@/lib/clearline/exports/month-end-pack";
import { isSampleOrg, SAMPLE_NOT_SIGNED, SAMPLE_NOT_SIGNED_REASON, sampleIntegrity } from "./integrity/sample";
import { AccessDenied, inEntityScope, requireEntity, type TenantContext, withTenant } from "./tenant";
import { listLedgerPostings } from "./ledger-posting";
import { postingsCsvRows } from "@/lib/clearline/merchant/ledger-postings-view";
import { listMerchantPayments, type PaymentFilters } from "./merchant";
import { baseUnitsToDecimal, transactionsCsv } from "@/lib/clearline/merchant/transactions-csv";
import { exceptionTypeLabel } from "@/lib/clearline/merchant/close-cockpit";
import { auditorGrantRecords } from "./org-admin";
import { auditorAccessCsvRows } from "@/lib/clearline/merchant/auditor-access";
import { recentRoots } from "./integrity/roots";
import { dailyRootsCsvRows } from "@/lib/clearline/integrity/daily-roots-csv";
import { QUEUE_STATUS_WORD, filterQueue, inTab, isClosed, overSla, type QueueAmount, type QueueFilter, type QueueTabId } from "@/lib/clearline/merchant/exception-queue";

/** The result digest as listed in manifest.json: the hash, which files it covers and which it leaves out and why. */
const digestSummary = (d: ResultDigest) => ({ alg: d.alg, sha256: d.sha256, files: d.files.map((f) => f.name), excluded: d.excluded,
  note: "Same inputs and decisions give the same hash on every re-run; files listed under excluded change on every export by design." });

/**
 * rc7 phase 3b exports, Finance, an Approver or an Admin only (merchant_export; rc8 founder decision 3). FILES only: nothing is posted to any ledger and
 * the posting rules are unchanged (still pending sign-off). Each export is audited with ids, counts and the file's
 * SHA-256 only, never contents.
 *
 * - Draft journal file in Xero's or QuickBooks' manual-journal import layout, for a sandbox / demo company, from the
 *   month's proposed journals whose posting rules are pending sign-off.
 * - Month-end pack: one ZIP with the batch bridges, the open exceptions (owner, reason, next step), the journal
 *   proposals (and both draft layouts), the provenance of every file used, the ledger-invoice comparison, the month's
 *   evidence pack and a manifest (rule-set version, policy revision, latest run, each file's SHA-256).
 */

const sha256 = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const DraftToolInput = z.enum(["xero", "quickbooks"]);

function requireExport(ctx: TenantContext) {
  if (!can(ctx.role, "merchant_export")) throw new AccessDenied(403, `Your role (${ctx.role}) does not allow exports.`);
}
const csv = (rows: unknown[][]) => rows.map((r) => r.map((v) => draftCell(v === null || v === undefined ? "" : String(v))).join(",")).join("\r\n") + "\r\n";

async function entityOf(tx: Tx, ctx: TenantContext, entityId: string) {
  requireEntity(ctx, entityId);
  const [ent] = await tx.select().from(t.merchantEntities).where(and(eq(t.merchantEntities.orgId, ctx.orgId), eq(t.merchantEntities.id, entityId)));
  if (!ent) throw new AccessDenied(404, "Not found.");
  return ent;
}

async function monthJournals(tx: Tx, ctx: TenantContext, entityId: string, month: string): Promise<DraftJournal[]> {
  const js = await tx.select().from(t.merchantJournalProposals).where(and(eq(t.merchantJournalProposals.orgId, ctx.orgId), eq(t.merchantJournalProposals.entityId, entityId),
    ne(t.merchantJournalProposals.status, "superseded"))).orderBy(asc(t.merchantJournalProposals.id));
  type Ev = { entryDate?: string | null; memo?: string; orderIds?: string[]; requiresApprovalOf?: string | null };
  const month_ = js.filter((j) => { const d = (j.evidenceRefs as Ev).entryDate; return d === null || d === undefined || d.startsWith(month); });
  const approval = await reconciliationApprovals(tx, ctx, entityId, month_.map((j) => ({ ...(j.evidenceRefs as Ev), id: j.id, lines: j.lines as DraftJournal["lines"] })));
  // feat/xero-part2: a journal Clearline posted to Xero (or holds any Xero record of) never goes into the file as well
  const ids = month_.map((j) => j.id);
  // A journal already sent to Xero by Clearline (Post to Xero, or a draft journal), even if that attempt then failed
  // (its answer may have been lost), stays out of the file: it is in Xero, or may be, never twice.
  const posted = new Set(ids.length ? [
    ...(await tx.select({ id: t.ledgerPostings.proposalId }).from(t.ledgerPostings)
      .where(and(eq(t.ledgerPostings.orgId, ctx.orgId), inArray(t.ledgerPostings.proposalId, ids), eq(t.ledgerPostings.sentToXero, true)))).map((r) => r.id),
    ...(await tx.select({ id: t.ledgerJournalDrafts.proposalId }).from(t.ledgerJournalDrafts)
      .where(and(eq(t.ledgerJournalDrafts.orgId, ctx.orgId), inArray(t.ledgerJournalDrafts.proposalId, ids)))).map((r) => r.id),
  ] : []);
  return month_.map((j) => {
    const ev = j.evidenceRefs as Ev;
    if (posted.has(j.id)) return { id: j.id, pattern: j.pattern, status: j.status, postingRuleStatus: j.postingRuleStatus, entryDate: ev.entryDate ?? null, memo: ev.memo ?? "", lines: j.lines as DraftJournal["lines"], approval: { approved: false, reason: "was sent to Xero by Clearline (posted, or written as a draft journal; see the Ledger page)" } };
    return { id: j.id, pattern: j.pattern, status: j.status, postingRuleStatus: j.postingRuleStatus, entryDate: ev.entryDate ?? null, memo: ev.memo ?? "", lines: j.lines as DraftJournal["lines"], approval: approval({ ...ev, id: j.id, lines: j.lines as DraftJournal["lines"] }) };
  });
}

const RECONCILED = ["matched", "matched_with_difference"];
/** Q1 (approved 2026-12-08): a part payment's own differences. The rest stays owed on the open invoice. */
const PART_PAID_TYPES = ["partial_payment_open", "underpayment"];
const PART_PAID_RULES = ["M4.tolerance.explained_outside_band", "M4.tolerance.underpayment_beyond_band"];
export interface ReconEvidence { id?: string; orderIds?: string[]; requiresApprovalOf?: string | null; lines?: { account: string; side: string }[] }
/**
 * docs/POSTING_RULES.md §0.6, "approved reconciliation" (as approved 2026-12-08, Q1): the journal names at least one
 * payment; every payment it covers has a stored match decision of matched (or matched with a difference) and no open or
 * in-review exception; and a journal that waits for an approval ("(on approval)" lines) waits for a write-off the
 * second person approved. A re-quote sent for review (resolution:<order>) is never approved here.
 * Q1: a PART PAYMENT's own confirmation (JP-CONF-…, no approval lines, no overpayment line, the payment's only
 * differences are "part paid" or "underpaid") is approved as it is: it credits receivable with what arrived, and the
 * invoice stays open for the rest (its exception tracks that). A settlement or refund still waits until every payment
 * in its batch is matched. Read-only.
 */
export async function reconciliationApprovals(tx: Tx, ctx: TenantContext, entityId: string, evs: ReconEvidence[]) {
  const wos = [...new Set(evs.map((e) => e.requiresApprovalOf).filter((x): x is string => !!x))];
  // only the payments these journals name, by primary key (org_id, order_id): no join, so the plan never depends on
  // table statistics (a join by entity timed out on a large, unanalysed test database)
  const orders = [...new Set(evs.flatMap((e) => e.orderIds ?? []))];
  const decided = new Map(orders.length ? (await tx.select({ o: t.matchRecords.orderId, d: t.matchRecords.decision, r: t.matchRecords.ruleId, x: t.matchRecords.explanation }).from(t.matchRecords)
    .where(and(eq(t.matchRecords.orgId, ctx.orgId), inArray(t.matchRecords.orderId, orders)))).map((r) => [r.o, r]) : []);
  const openEx = new Set((await tx.select({ o: t.reconExceptions.orderId }).from(t.reconExceptions)
    .where(and(eq(t.reconExceptions.orgId, ctx.orgId), eq(t.reconExceptions.entityId, entityId), ne(t.reconExceptions.status, "resolved")))).map((r) => r.o));
  const woStatus = new Map(wos.length ? (await tx.select({ id: t.writeoffProposals.id, s: t.writeoffProposals.status }).from(t.writeoffProposals)
    .where(and(eq(t.writeoffProposals.orgId, ctx.orgId), inArray(t.writeoffProposals.id, wos)))).map((r) => [r.id, r.s]) : []);
  // v4 P3: a payment to the company's own wallet is reconciled by its approved match, while that match counts
  const matched = evs.some((e) => e.id?.startsWith(RECEIPT_JOURNAL_PREFIX)) ? new Set((await matchedReceipts(tx, ctx.orgId)).map(receiptJournalId)) : new Set<string>();
  const partPaid = (o: string) => {
    const m = decided.get(o);
    const diffs = ((m?.x as { differences?: { type: string }[] } | undefined)?.differences) ?? [];
    return !!m && PART_PAID_RULES.includes(m.r) && diffs.length > 0 && diffs.every((d) => PART_PAID_TYPES.includes(d.type));
  };
  return (ev: ReconEvidence): { approved: boolean; reason?: string } => {
    const os = ev.orderIds ?? [];
    if (!os.length) return { approved: false, reason: "names no payment, so there is no reconciliation to approve" };
    if (ev.id?.startsWith(RECEIPT_JOURNAL_PREFIX)) return matched.has(ev.id) ? { approved: true } : { approved: false, reason: "belongs to a match that no longer counts" };
    const confirmation = !!ev.id?.startsWith("JP-CONF-") && !ev.requiresApprovalOf && !(ev.lines ?? []).some((l) => l.account === "customer_overpayments");
    if (confirmation && os.length === 1 && partPaid(os[0])) return { approved: true };
    const notMatched = os.filter((o) => !RECONCILED.includes(decided.get(o)?.d ?? ""));
    if (notMatched.length) return { approved: false, reason: `payment ${notMatched.join(", ")} is not matched` };
    const ex = os.filter((o) => openEx.has(o));
    if (ex.length) return { approved: false, reason: `payment ${ex.join(", ")} has an open exception` };
    if (ev.requiresApprovalOf && woStatus.get(ev.requiresApprovalOf) !== "approved") return { approved: false, reason: `waits for ${ev.requiresApprovalOf} to be approved` };
    return { approved: true };
  };
}

/** The account codes mapped on the org's active Xero connection, if there is one (else the file carries account keys). */
async function xeroAccountCodes(tx: Tx, ctx: TenantContext): Promise<Record<string, string>> {
  const [conn] = await tx.select({ id: t.ledgerConnections.id }).from(t.ledgerConnections)
    .where(and(eq(t.ledgerConnections.orgId, ctx.orgId), eq(t.ledgerConnections.provider, "xero"), eq(t.ledgerConnections.status, "active"))).limit(1);
  if (!conn) return {};
  const maps = await tx.select().from(t.ledgerAccountMaps).where(and(eq(t.ledgerAccountMaps.orgId, ctx.orgId), eq(t.ledgerAccountMaps.connectionId, conn.id)));
  return Object.fromEntries(maps.map((m) => [m.clearlineAccount, m.ledgerAccountCode]));
}
const LockDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();
const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

/** A draft journal file for a sandbox ledger: never posted; posting rules pending sign-off. */
export async function journalDraftFile(ctx: TenantContext, entityId: string, month: string, tool: DraftTool, lockDate?: string | null) {
  requireExport(ctx);
  const m = Month.parse(month);
  const v = DraftToolInput.parse(tool);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const ent = await entityOf(tx, ctx, entityId);
    const journals = await monthJournals(tx, ctx, entityId, m);
    const lock = LockDate.parse(lockDate);
    const d = journalDraftCsv(v, journals, ent.functionalCurrency, lastDay(m), v === "xero" ? { lockDate: lock, accountCodes: await xeroAccountCodes(tx, ctx) } : {});
    const digest = sha256(d.body);
    await serverAudit(tx, ctx, "merchant_journal_draft_exported", "merchant_entity", entityId, `Draft ${v} journal file for ${entityId} ${m}: ${d.journals} journal(s), ${d.lines} line(s); sandbox only, nothing posted (sha256 ${digest.slice(0, 12)}…)`,
      { tool: v, month: m, journals: d.journals, lines: d.lines, sha256: digest, ...(d.skipped ? { skipped: d.skipped.map((x) => x.id), lockDate: lock ?? null } : {}) });
    return { body: d.body, sha256: digest, journals: d.journals, skipped: d.skipped ?? [], fileName: `clearline-${v}-journal-DRAFT-${ctx.orgSlug}-${entityId}-${m}.csv`, contentType: "text/csv; charset=utf-8" };
  });
}

/** The month-end pack's files and manifest (one transaction; read only). */
async function monthEndFiles(tx: Tx, ctx: TenantContext, entityId: string, m: string) {
    const ent = await entityOf(tx, ctx, entityId);
    const label = await orgLabel(tx, ctx.orgId);
    const cur = ent.functionalCurrency;
    const amt = (minor: bigint | string | number) => plainAmount(BigInt(minor), cur);
    let input;
    try { input = await loadReconcileInput(tx, ctx.orgId, entityId); } catch (e) { if (e instanceof MissingEntity) throw new AccessDenied(404, "Not found."); throw e; }
    const { prev, policyRevision } = await runState(tx, ctx.orgId, entityId);
    const names = await memberNames(tx, ctx.orgId);
    const who = (id: string | null) => (id ? names.get(id) ?? "A former member" : "");

    // bridges: the month's settlement batches (provider day in the month), as the engine ties them now
    const bridges = reconcile(input).bridges.filter((b) => b.providerDay.startsWith(m));
    const batches = new Map((bridges.length ? await tx.select().from(t.settlementBatches).where(and(eq(t.settlementBatches.orgId, ctx.orgId), inArray(t.settlementBatches.batchId, bridges.map((b) => b.batchId)))) : []).map((b) => [b.batchId, b]));
    const bridgesCsv = csv([["batch_id", "provider_day", "currency", "gross", "fees", "refunds", "net", "bank_line_id", "bank_line", "tied", "settlement_verified", "bank_evidence", "settled", "payments"],
      ...bridges.map((b) => { const r = batches.get(b.batchId); return [b.batchId, b.providerDay, b.currency, r ? plainAmount(r.grossMinor, b.currency) : "", r ? plainAmount(r.feesMinor, b.currency) : "", r ? plainAmount(r.refundsMinor, b.currency) : "",
        r ? plainAmount(r.netMinor, b.currency) : "", b.bankLineId ?? "", b.bankLineLabel ?? (b.bankLineSource ?? ""), b.tied, b.settlementVerified, b.bankEvidence, b.settled, b.paymentIds.length]; })]);

    // exceptions of the entity's orders that are still open: owner, reason, next step
    const orders = input.invoices.map((i) => i.orderId);
    const exs = orders.length ? await tx.select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, ctx.orgId), inArray(t.reconExceptions.orderId, orders), sql`${t.reconExceptions.status} <> 'resolved'`)).orderBy(asc(t.reconExceptions.id)) : [];
    const exceptionsCsv = csv([["exception_id", "order_id", "owner_role", "owner", "reason", "next_step", "status", "opened_at"],
      ...exs.map((e) => [e.id, e.orderId, e.ownerRole, who(e.ownerUserId), e.reason, e.nextStep, e.status, e.openedAt.toISOString()])]);

    // journal proposals (all of the month) and the two sandbox draft layouts
    const journals = await monthJournals(tx, ctx, entityId, m);
    const journalsCsv = csv([["journal_id", "entry_date", "pattern", "status", "posting_rule_status", "side", "account", "amount", "currency", "memo"],
      ...journals.flatMap((j) => j.lines.map((l) => [j.id, j.entryDate ?? "", j.pattern, j.status, j.postingRuleStatus, l.side, l.account, amt(l.amountMinor), cur, j.memo]))]);
    const xero = journalDraftCsv("xero", journals, cur, lastDay(m)), qbo = journalDraftCsv("quickbooks", journals, cur, lastDay(m));

    // provenance of every file used for this entity (uploads that reached reconciliation)
    const ups = await tx.select().from(t.uploads).where(and(eq(t.uploads.orgId, ctx.orgId), eq(t.uploads.entityId, entityId), eq(t.uploads.status, "normalised"))).orderBy(asc(t.uploads.createdAt));
    const provenanceCsv = csv([["upload_id", "file_type", "file_format", "file_name", "sha256", "rows", "accepted", "warnings", "rejected", "duplicates", "template_id", "template_version", "uploaded_by", "confirmed_by", "confirmed_at", "normalised_at", "delete_after"],
      ...ups.map((u) => [u.id, u.fileType, u.fileFormat, u.originalName, u.contentSha256, u.rowCount, u.acceptedCount, u.warningCount, u.rejectedCount, u.duplicateCount, u.templateId ?? "", u.templateVersion ?? "",
        who(u.uploadedBy), who(u.confirmedBy), u.confirmedAt?.toISOString() ?? "", u.normalisedAt?.toISOString() ?? "", u.deleteAfter.toISOString()])]);

    // ledger invoices against the orders in reconciliation (reference only; never changes a decision)
    const ledger = await openRows(tx, ctx.orgId, "ledger_invoices", await tx.select().from(t.ledgerInvoices).where(and(eq(t.ledgerInvoices.orgId, ctx.orgId), eq(t.ledgerInvoices.entityId, entityId))).orderBy(asc(t.ledgerInvoices.invoiceNumber)));
    const inv = new Map(input.invoices.map((i) => [i.orderId, i]));
    // v1 (#173): a token-priced order has no fiat price; its fiat value is the stored record's, at a recorded rate, or
    // "needs a rate" (never 0, and never compared as if it were 0)
    const priced = input.invoices.filter((i) => i.price).map((i) => i.orderId);
    const rated = new Map((priced.length ? await tx.select({ orderId: t.matchRecords.orderId, ledger: t.matchRecords.ledger }).from(t.matchRecords)
      .where(and(eq(t.matchRecords.orgId, ctx.orgId), inArray(t.matchRecords.orderId, priced))) : [])
      .map((r) => [r.orderId, (r.ledger as { fiatValue?: { status: string; amountMinor?: string } }).fiatValue] as const)
      .filter(([, f]) => f?.status === "rated").map(([id, f]) => [id, BigInt(f!.amountMinor!)] as const));
    const orderFiat = (o: (typeof input.invoices)[number]) => (o.price ? rated.get(o.orderId) : o.amountMinor);
    const ledgerCsv = csv([["invoice_number", "order_ref", "ledger_total", "ledger_amount_due", "ledger_status", "order_amount", "comparison"],
      ...ledger.map((l) => { const o = l.orderRef ? inv.get(l.orderRef) : undefined; const of = o ? orderFiat(o) : undefined; return [l.invoiceNumber, l.orderRef ?? "", amt(l.totalMinor), l.amountDueMinor === null ? "" : amt(l.amountDueMinor), l.status,
        !o ? "" : of === undefined ? NEEDS_A_RATE : amt(of), !l.orderRef ? "no_order_reference" : !o ? "order_not_in_reconciliation" : of === undefined ? "order_fiat_value_needs_rate" : of === l.totalMinor && l.currency === o.currency ? "same_amount" : "amount_differs"]; })]);

    const evidence = JSON.stringify(await packData(tx, ctx, { kind: "month", entityId, month: m }), null, 2) + "\n";
    const files: [string, string][] = [
      ["bridges.csv", bridgesCsv], ["exceptions.csv", exceptionsCsv], ["journal-proposals.csv", journalsCsv], ["xero-manual-journal-DRAFT.csv", xero.body],
      ["quickbooks-journal-DRAFT.csv", qbo.body], ["provenance.csv", provenanceCsv], ["ledger-invoices.csv", ledgerCsv], ["evidence-pack.json", evidence],
    ];
    const manifest = {
      label, marking: DRAFT_MARKING, organisation: ctx.orgName, entity: { id: ent.id, name: ent.name, currency: cur, timezone: ent.timezone, ledger: ent.ledger }, month: m,
      ruleSetVersion: prev?.ruleSetVersion ?? RULE_SET_VERSION, currentRuleSetVersion: RULE_SET_VERSION, policyRevision, latestRun: prev ? { id: prev.id, at: prev.finishedAt.toISOString(), status: prev.status, inputSha256: prev.inputSha256 } : null,
      postingRuleStatus: "pending_sign_off", note: "Files only. Nothing was posted to any ledger. Journal drafts are for a sandbox / demo company and need an accountant's review.",
      counts: { bridges: bridges.length, openExceptions: exs.length, journals: journals.length, draftedJournals: xero.journals, files: ups.length, ledgerInvoices: ledger.length },
      files: files.map(([name, body]) => ({ name, sha256: sha256(body) })),
    };
    return { files, manifest, ups, journals, exs, evidence: JSON.parse(evidence) as Awaited<ReturnType<typeof packData>> };
}

/** The month-end pack as one ZIP (the same data gives the same files; the evidence pack's audit trail grows with each export). */
export async function monthEndPack(ctx: TenantContext, entityId: string, month: string) {
  requireExport(ctx);
  const m = Month.parse(month);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const { files, manifest, ups, journals, exs } = await monthEndFiles(tx, ctx, entityId, m);
    const withDigest = { ...manifest, resultDigest: digestSummary(resultDigest(files.map(([name, data]) => ({ name, data })))) };
    const zip = storeZip([["manifest.json", JSON.stringify(withDigest, null, 2) + "\n"] as [string, string], ...files].map(([name, data]) => ({ name, data })), lastDay(m));
    const digest = sha256(zip);
    await serverAudit(tx, ctx, "merchant_month_end_pack_exported", "merchant_entity", entityId, `Month-end pack for ${entityId} ${m}: ${files.length + 1} files, ${journals.length} journal proposal(s), ${exs.length} open exception(s), ${ups.length} source file(s) (sha256 ${digest.slice(0, 12)}…)`,
      { month: m, sha256: digest, counts: manifest.counts, uploadIds: ups.map((u) => u.id), journalIds: journals.map((j) => j.id), ruleSetVersion: manifest.ruleSetVersion, policyRevision: manifest.policyRevision });
    return { body: zip, sha256: digest, fileName: `clearline-month-end-${ctx.orgSlug}-${entityId}-${m}.zip`, contentType: "application/zip", manifest: withDigest };
  });
}

/**
 * ledger-grade part 4: the month-end pack's files as a SIGNED pack (src/server/integrity/pack.ts): the same files plus
 * integrity.json (signed daily roots; an inclusion proof for every audit event of the month's evidence and every
 * imported file) and signature.json (Ed25519 over manifest.json, or UNSIGNED when no key is configured).
 */
export async function monthEndSignedPack(ctx: TenantContext, entityId: string, month: string) {
  requireExport(ctx);
  const m = Month.parse(month);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const { files, manifest, ups, evidence } = await monthEndFiles(tx, ctx, entityId, m);
    const { files: _listed, ...base } = manifest;
    void _listed;
    // v1/email-access: a sample company's pack is unsigned, without daily roots (fictional data is never signed)
    const sample = await isSampleOrg(tx, ctx.orgId);
    const integ = sample ? sampleIntegrity(ctx.orgId) : await packIntegrity(tx, ctx.orgId, { auditSeqs: evidence.auditTrail.map((a) => a.seq), uploadIds: ups.map((u) => u.id) });
    // v3 Step 9 (WOW 5): the certificate and the payments list, machine-readable, hashed in manifest.json and signed with it
    const model = await monthEndPackModel(tx, ctx, entityId, m);
    const cert = certificateFiles(model, monthEndChecks(model));
    files.push(["certificate.json", cert.certificateJson], ["payments.csv", cert.paymentsCsv]);
    // v3 Step 9 (WOW 5): one hash over the derived results, the same on every re-run of the same inputs and decisions
    const digest = resultDigest(files.map(([name, data]) => ({ name, data })));
    const sealed = sealPack(files.map(([name, data]) => ({ name, data })), { type: "clearline.month-end-pack", organisationId: ctx.orgId, ...base, resultDigest: digestSummary(digest) }, integ, lastDay(m),
      sample ? { unsignedReason: SAMPLE_NOT_SIGNED_REASON } : {});
    await serverAudit(tx, ctx, "merchant_month_end_pack_exported", "merchant_entity", entityId, `Signed month-end pack for ${entityId} ${m}: ${integ.records.length} record(s) with inclusion proofs, ${integ.roots.length} daily root(s), ${sealed.signed ? `signed (${sealed.keyId})` : sample ? SAMPLE_NOT_SIGNED : "UNSIGNED (no signing key configured)"} (sha256 ${sealed.sha256.slice(0, 12)}…)`,
      { month: m, format: "signed", sha256: sealed.sha256, signed: sealed.signed, keyId: sealed.keyId, records: integ.records.length, roots: integ.roots.length });
    return { body: sealed.body, sha256: sealed.sha256, signed: sealed.signed, fileName: `clearline-month-end-${ctx.orgSlug}-${entityId}-${m}-${sample ? "unsigned" : "signed"}.zip`, contentType: "application/zip", manifest: sealed.manifest };
  });
}

/** The latest month that has journal proposals or reconciled payments for an entity (for the export screen). */
export async function exportMonths(ctx: TenantContext, entityId: string) {
  requireExport(ctx);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    await entityOf(tx, ctx, entityId);
    const rows = await tx.select({ d: sql<string | null>`${t.merchantJournalProposals.evidenceRefs} ->> 'entryDate'` }).from(t.merchantJournalProposals)
      .where(and(eq(t.merchantJournalProposals.orgId, ctx.orgId), eq(t.merchantJournalProposals.entityId, entityId))).orderBy(desc(t.merchantJournalProposals.id));
    return [...new Set(rows.map((r) => r.d?.slice(0, 7)).filter((x): x is string => !!x))].sort();
  }, { read: true });
}

/**
 * v1 overnight: results as plain CSV for a spreadsheet. kind "exceptions": every open exception with its owner, reason
 * and next step; kind "matched": every payment decided matched or matched_with_difference, with its rule and the bank
 * evidence level. Same role rule as the other exports, entity scope applied, formula-safe cells, audited, hashed.
 */
export const ResultsKind = z.enum(["exceptions", "matched"]);
export async function resultsCsv(ctx: TenantContext, kind: z.infer<typeof ResultsKind>) {
  requireExport(ctx);
  const k = ResultsKind.parse(kind);
  return withTenant({ userId: ctx.userId, orgId: ctx.orgId }, async (tx) => {
    const inScope = (entityId: string | null) => ctx.entityScope === null || (entityId !== null && ctx.entityScope.includes(entityId));
    let rows: unknown[][];
    if (k === "exceptions") {
      const names = await memberNames(tx, ctx.orgId);
      const ex = await tx.select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, ctx.orgId), ne(t.reconExceptions.status, "resolved")))
        .orderBy(asc(t.reconExceptions.openedAt), asc(t.reconExceptions.id));
      rows = [["exception_id", "order_id", "entity", "status", "owner_role", "owner", "reason", "next_step", "opened_at"],
        ...ex.filter((e) => inScope(e.entityId)).map((e) => [e.id, e.orderId, e.entityId, e.status, e.ownerRole, e.ownerUserId ? names.get(e.ownerUserId) ?? "A former member" : "", e.reason, e.nextStep, e.openedAt.toISOString()])];
    } else {
      const recs = await tx.select({ orderId: t.matchRecords.orderId, decision: t.matchRecords.decision, ruleId: t.matchRecords.ruleId, bankEvidence: t.matchRecords.bankEvidence,
        settled: t.matchRecords.settled, computedAt: t.matchRecords.computedAt, entityId: t.invoices.entityId }).from(t.matchRecords)
        .innerJoin(t.invoices, and(eq(t.invoices.orgId, t.matchRecords.orgId), eq(t.invoices.orderId, t.matchRecords.orderId)))
        .where(and(eq(t.matchRecords.orgId, ctx.orgId), inArray(t.matchRecords.decision, ["matched", "matched_with_difference"]))).orderBy(asc(t.matchRecords.orderId));
      rows = [["order_id", "entity", "decision", "rule", "bank_evidence", "settled", "decided_at"],
        ...recs.filter((r) => inScope(r.entityId)).map((r) => [r.orderId, r.entityId, r.decision, r.ruleId, r.bankEvidence, r.settled ? "yes" : "no", r.computedAt.toISOString()])];
    }
    const body = csv(rows);
    const digest = sha256(body);
    await serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `${k === "exceptions" ? "Open exceptions" : "Matched payments"} CSV: ${rows.length - 1} row(s) (sha256 ${digest.slice(0, 12)}…)`,
      { format: "csv", scope: k, counts: { rows: rows.length - 1 }, sha256: digest });
    return { body, sha256: digest, fileName: `clearline-${k}-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
  });
}

/**
 * v4 M3b (mockup 05-exceptions, "Export CSV"): the Exceptions list for the page's own tab and filters, closed rows
 * included. The amount is an exact signed decimal; an amount without a recorded rate is empty and says so. Same role
 * rule, entity scope, formula-safe cells and audit entry as the other exports.
 */
export async function exceptionsListCsv(ctx: TenantContext, tab: QueueTabId, f: QueueFilter) {
  requireExport(ctx);
  const now = pageNow((await merchantShell(ctx)).dataMode);
  const list = filterQueue((await exceptionQueue(ctx)).exceptions, f, ctx.userId, now).filter((e) => inTab(tab, e.queueStatus));
  const amount = (a: QueueAmount) => (!a ? ["", "", ""] : a.kind === "needs_rate" ? ["", "", "needs a recorded rate"]
    : a.kind === "token" ? [baseUnitsToDecimal(a.base, a.decimals), a.symbol, "token units"] : [baseUnitsToDecimal(a.minor, FIAT_DECIMALS[a.currency as FiatCurrency] ?? 2), a.currency, "still to explain"]);
  // B296 (closes #639's gap): the transfer an exception is about, as the screen names it (B215, B294): a receipt no invoice
  // claims, or a transfer-level exception (a look-alike sender's dust, a look-alike token). Its token amount fills the
  // amount columns when the exception has none of its own; the new columns go last so existing readers keep theirs.
  // The sender address is in the file as in the Transactions CSV's from_addresses; the matched customer stays screen only (B213).
  const transferOf = (e: (typeof list)[number]) => e.seen ?? (e.receipt ? { ...e.receipt, amount: null } : null);
  const body = csv([["exception_id", "order_id", "entity", "status", "type", "amount", "unit", "amount_note", "team", "owner", "opened_at", "closed_at", "over_age_target", "reason", "next_step", "suggested_resolution",
    "network", "tx_hash", "log_index", "from_address"],
    ...list.map((e) => { const t = transferOf(e); return [e.id, e.orderId ?? "", e.entityId ?? "", QUEUE_STATUS_WORD[e.queueStatus], exceptionTypeLabel(e.type), ...amount(e.amount ?? t?.amount ?? null), e.ownerRole, e.ownerName ?? "", e.openedAt, e.closedAt ?? "",
      isClosed(e.queueStatus) ? "" : overSla(e, now) ? "yes" : "no", e.reason, e.nextStep, isClosed(e.queueStatus) ? "" : e.suggestion?.label ?? "",
      t?.network ?? "", t?.txHash ?? "", t ? t.logIndex : "", t ? e.sender ?? "" : ""]; })]);
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Exceptions list CSV (${tab}): ${list.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: `exceptions_list:${tab}`, counts: { rows: list.length }, sha256: digest }));
  return { body, sha256: digest, fileName: `clearline-exceptions-${tab.replace("_", "-")}-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/** v4 M3b: the Journal's lines for the page's own tab and filters, exact decimals. Same role rule, entity scope and audit entry as the other exports. */
export async function journalLinesCsv(ctx: TenantContext, tab: JournalTab, f: JournalFilter) {
  requireExport(ctx);
  const rows = filterJournal(await journalEntries(ctx), f).filter((e) => inJournalTab(tab, e)).flatMap((e) => e.lines.map((l) => {
    const amount = baseUnitsToDecimal(l.amountMinor, FIAT_DECIMALS[e.currency as FiatCurrency] ?? 2);
    return [e.date ?? "", e.id, e.entityId, JOURNAL_STATUS_LABEL[e.status], accountName(l.account), l.side === "debit" ? amount : "", l.side === "credit" ? amount : "", e.currency, l.orderId ?? "", l.batchId ?? "", l.onApproval ?? "", e.memo];
  }));
  const body = csv([["date", "entry", "entity", "status", "account", "debit", "credit", "currency", "invoice", "batch", "only_after_approval_of", "memo"], ...rows]);
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Journal lines CSV (${tab}): ${rows.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: `journal_lines:${tab}`, counts: { rows: rows.length }, sha256: digest }));
  return { body, sha256: digest, fileName: `clearline-journal-${tab}-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/** v4 M3b: a report from the Reports screen, from the same rows and rules as the page. An entity outside the member's scope is refused like one that does not exist. Same role rule and audit entry as the other exports. */
export async function reportCsv(ctx: TenantContext, r: { report: "aging"; entity: string | null } | { report: "reconciliation"; entity: string; month: string }) {
  requireExport(ctx);
  const shell = await merchantShell(ctx), ent = shell.entities.find((e) => e.id === r.entity);
  if (r.entity !== null && !ent) throw new AccessDenied(404, "Not found.");
  const all = await invoicesList(ctx);
  const money = (minor: string | null, currency: string) => (minor === null ? "" : baseUnitsToDecimal(minor, FIAT_DECIMALS[currency as FiatCurrency] ?? 2));
  let rows: unknown[][];
  if (r.report === "aging") {
    const offset = new Map(shell.entities.map((e) => [e.id, e.utcOffsetMinutes]));
    const aged = agingReport(r.entity ? all.filter((i) => i.entityId === r.entity) : all, pageNow(shell.dataMode), (id) => offset.get(id) ?? 0);
    // B128: due_on is empty when the accounting system gives no due date; days_past_due then counts from the issue date
    rows = [["invoice", "entity", "issued_at", "due_on", "status", "days_past_due", "age_band", "still_open", "currency"],
      ...aged.invoices.map((i) => [i.row.orderId, i.row.entityId, i.row.issuedAt, i.from === "due" ? i.row.dueOn : "", INVOICE_STATE_LABEL[i.row.state], i.days, AGE_BUCKETS[i.bucket].replace("–", "-"), money(i.row.openMinor, i.row.currency), i.row.currency])];
  } else {
    const line = (c: string, label: string, l: { count: number; invoicedMinor: string; settledMinor: string; openMinor: string; unstated: number }) =>
      [r.entity, r.month, c, label, l.count, money(l.invoicedMinor, c), money(l.settledMinor, c), money(l.openMinor, c), l.unstated];
    rows = [["entity", "month", "currency", "result", "invoices", "invoiced", "settled", "still_open", "invoices_without_a_stated_amount"],
      ...reconciliationReport(issuedIn(all, r.entity, r.month, ent!.utcOffsetMinutes)).flatMap((c) => [...c.lines.map((l) => line(c.currency, INVOICE_STATE_LABEL[l.state], l)), line(c.currency, "Total", c.total)])];
  }
  const body = csv(rows), digest = sha256(body), scope = r.report === "aging" ? r.entity ?? "all" : `${r.entity}-${r.month}`;
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `${r.report === "aging" ? "Aging" : "Reconciliation"} report CSV (${scope}): ${rows.length - 1} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: `report:${r.report}:${scope}`, counts: { rows: rows.length - 1 }, sha256: digest }));
  return { body, sha256: digest, fileName: `clearline-${r.report}-${ctx.orgSlug}-${scope}.csv`, contentType: "text/csv; charset=utf-8" };
}

/**
 * v4 M3b Approvals "Export CSV" (B146; brief: every table exports, and the audit trail records who, what and when): the
 * decided and superseded requests the screen lists, newest first (listMerchantApprovals: the newest 200 of those, every waiting one, entity scope
 * applied), with the maker, the checker, the reason and the SHA-256 of the version decided. Finance, an Approver or an
 * Admin (merchant_export). Audited with the row count and SHA-256 only.
 */
export async function approvalsCsv(ctx: TenantContext, view: "decided" | "waiting" | "to_submit" = "decided") {
  requireExport(ctx);
  const list = await listMerchantApprovals(ctx);
  if (view === "to_submit") {
    // B264: the engine's write-offs not yet sent for approval, as the screen lists them (entity scope applied there)
    const ws = list.writeoffsToSubmit;
    const body = csv(writeoffsToSubmitCsvRows(ws, (minor, currency) => baseUnitsToDecimal(minor, FIAT_DECIMALS[currency as FiatCurrency] ?? 2)));
    const digest = sha256(body);
    await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Write-offs not yet submitted CSV: ${ws.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
      { format: "csv", scope: "writeoffs_to_submit", counts: { rows: ws.length }, sha256: digest }));
    return { body, sha256: digest, rows: ws.length, fileName: `clearline-writeoffs-to-submit-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
  }
  const all = list.requests;
  // B263: view "waiting" is the "Awaiting a decision" list; the default stays the decided and superseded table (B146)
  const waiting = view === "waiting";
  const rows = all.filter((r) => (r.status === "pending") === waiting);
  const body = csv(waiting ? waitingApprovalsCsvRows(rows) : approvalsCsvRows(rows));
  const digest = sha256(body);
  const scope = waiting ? "approvals_waiting" : "approvals";
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `${waiting ? "Approvals awaiting a decision" : "Approvals"} CSV: ${rows.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope, counts: { rows: rows.length }, sha256: digest }));
  return { body, sha256: digest, rows: rows.length, fileName: `clearline-approvals-${waiting ? "waiting-" : ""}${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/**
 * B255: Evidence > Auditor access "Export CSV": every auditor grant of the organisation, as the page lists it. Only an
 * Admin with access to every entity, the one role the database lets read other people's grants (drizzle/0078); anyone
 * else 403. Audited with the count and SHA-256 only. Read-only: exporting grants, extends or ends nothing.
 */
export async function auditorAccessCsv(ctx: TenantContext, now = new Date()) {
  const grants = await auditorGrantRecords(ctx);
  if (!grants) throw new AccessDenied(403, "Only an Admin with access to every entity sees auditor access.");
  const body = csv(auditorAccessCsvRows(grants, now));
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Auditor access CSV: ${grants.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "auditor_access", counts: { rows: grants.length }, sha256: digest }));
  return { body, sha256: digest, rows: grants.length, fileName: `clearline-auditor-access-${ctx.orgSlug}-${now.toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/**
 * B261: Evidence > "Tamper-evident records" "Export CSV": the daily roots the page lists (`recentRoots`, the newest 7),
 * with the full root, the signed statement and the signature as stored. Same role rule as the page (merchant_export);
 * audited with the count and SHA-256 only. Read-only: it seals no root and signs nothing.
 */
export async function dailyRootsCsv(ctx: TenantContext, now = new Date()) {
  requireExport(ctx);
  const roots = await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => recentRoots(tx, ctx.orgId, 7), { read: true });
  const body = csv(dailyRootsCsvRows(roots.map((r) => ({ day: r.day, root: r.root, leafCount: r.leafCount, treeAlg: r.treeAlg, leafAlg: r.leafAlg, statement: r.statement,
    signature: r.signature, sigAlg: r.sigAlg, keyId: r.keyId, computedBy: r.computedBy, computedAt: r.computedAt.toISOString() }))));
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Daily roots CSV: ${roots.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "daily_roots", counts: { rows: roots.length }, sha256: digest }));
  return { body, sha256: digest, rows: roots.length, fileName: `clearline-daily-roots-${ctx.orgSlug}-${now.toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/** v4 M3b: the Invoices list for the page's own tab and filters. Exact decimals; an open amount the records do not state is empty. Same role rule, entity scope and audit entry as the other exports. */
export async function invoicesListCsv(ctx: TenantContext, tab: InvoiceTab, f: InvoiceFilter) {
  requireExport(ctx);
  const list = filterInvoices(await invoicesList(ctx), f).filter((r) => inInvoiceTab(tab, r.state));
  const money = (minor: string | null, currency: string) => (minor === null ? "" : baseUnitsToDecimal(minor, FIAT_DECIMALS[currency as FiatCurrency] ?? 2));
  const body = csv([["invoice", "entity", "issued_at", "status", "amount", "amount_unit", "still_open", "currency", "network", "exception_id"],
    ...list.map((r) => [r.orderId, r.entityId, r.issuedAt, INVOICE_STATE_LABEL[r.state], r.token ? baseUnitsToDecimal(r.token.base, r.token.decimals) : money(r.amountMinor, r.currency), r.token?.symbol ?? r.currency,
      money(r.openMinor, r.currency), r.currency, r.network ?? "", r.exceptionId ?? ""])]);
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Invoices list CSV (${tab}): ${list.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: `invoices_list:${tab}`, counts: { rows: list.length }, sha256: digest }));
  return { body, sha256: digest, fileName: `clearline-invoices-${tab.replace("_", "-")}-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/** The most postings one Ledger > Posting log "Export CSV" holds: the log's own cap (listLedgerPostings, B145). */
export const POSTINGS_CSV_MAX = 200;
/**
 * v4 M6 Ledger > Posting log "Export CSV" (B145; brief: every table exports, and the sync is "behind an approval step"
 * with its result kept): every posting the screen lists (up to POSTINGS_CSV_MAX), last change first, with the member's
 * entity scope (the database applies it; filtered here again so the file can never hold more than the screen).
 * Finance, an Approver or an Admin (merchant_export). Audited with the row count and SHA-256 only. Reads only: it never
 * calls Xero.
 */
export async function ledgerPostingsCsv(ctx: TenantContext) {
  requireExport(ctx);
  const rows = (await listLedgerPostings(ctx, POSTINGS_CSV_MAX)).filter((x) => inEntityScope(ctx, x.entityId));
  const body = csv(postingsCsvRows(rows));
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Posting log CSV: ${rows.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "ledger_postings", counts: { rows: rows.length }, sha256: digest }));
  return { body, sha256: digest, rows: rows.length, fileName: `clearline-posting-log-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/**
 * v4 M3b (mockup 06-wallets, "Export CSV"): the Wallets screen's open tab (your wallets, deposit addresses,
 * counterparty wallets or removed), the same rows as the page (walletsView, entity scope applied). Public addresses
 * and transfer counts only. Finance, an Approver or an Admin (merchant_export); audited with the row count and SHA-256 only.
 */
export async function walletsListCsv(ctx: TenantContext, tab: WalletTab) {
  requireExport(ctx);
  const rows = (await walletsView(ctx, pageNow((await merchantShell(ctx)).dataMode))).rows[tab];
  const body = csv(walletCsvRows(tab, rows));
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Wallets CSV (${tab}): ${rows.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: `wallets:${tab}`, counts: { rows: rows.length }, sha256: digest }));
  return { body, sha256: digest, fileName: `clearline-wallets-${tab}-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/** B240, B380: Wallets > Custodian "Export CSV", every movement of the member's entity scope (the screen lists the newest 500), audited with the count and SHA-256 only. */
export async function offchainListCsv(ctx: TenantContext) {
  requireExport(ctx);
  const lines = await offchainLinesInScope(ctx, "all");
  const body = csv(offchainCsvRows(lines));
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Wallets CSV (custodian): ${lines.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "wallets:custodian", counts: { rows: lines.length }, sha256: digest }));
  return { body, sha256: digest, fileName: `clearline-wallets-custodian-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/**
 * B249: Reconciliation workbench "Export CSV", the same unmatched payments, open invoices and suggestions as the page
 * (entity chip applied; an entity outside the person's scope or unknown is ignored, as the page does). Finance, an
 * Approver or an Admin (merchant_export). Audited with the counts and SHA-256 only.
 */
export async function workbenchCsv(ctx: TenantContext, entity: string | null) {
  requireExport(ctx);
  const v = await reconciliationWorkbench(ctx);
  const only = entity && v.entities.some((e) => e.id === entity) ? entity : null;
  const inEntity = (id: string | null) => !only || id === only;
  const payments = v.payments.filter((p) => inEntity(p.entityId)), invoices = v.invoices.filter((i) => inEntity(i.entityId));
  const suggestions = v.suggestions.filter((x) => payments.some((p) => p.key === x.key));
  const names = new Map(v.entities.map((e) => [e.id, e.name]));
  const body = csv(workbenchCsvRows(payments, invoices, suggestions, (id) => (id ? names.get(id) ?? id : "")));
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId,
    `Reconciliation CSV: ${payments.length} payment(s), ${invoices.length} invoice(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: only ? `reconciliation:${only}` : "reconciliation", counts: { payments: payments.length, invoices: invoices.length, suggestions: suggestions.length }, sha256: digest }));
  return { body, sha256: digest, fileName: `clearline-reconciliation-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/**
 * v4 M3b (mockup 02-transactions, "Export CSV"): the Transactions list for the same filters as the page (every row
 * that passes them, not only the page shown), one row per payment (transactions-csv.ts). Finance, an Approver or an
 * Admin (merchant_export), entity scope applied by listMerchantPayments. Audited with the row count and SHA-256 only.
 */
export async function transactionsListCsv(ctx: TenantContext, filters: z.input<typeof PaymentFilters>, orders: readonly string[] = []) {
  requireExport(ctx);
  const all = await listMerchantPayments(ctx, filters);
  const rows = orders.length ? all.filter((r) => orders.includes(r.orderId)) : all;
  const body = transactionsCsv(rows);
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_transactions_exported", "organization", ctx.orgId,
    `Transactions CSV: ${rows.length} row(s) (sha256 ${digest.slice(0, 12)}…)`, { format: "csv", scope: "transactions", counts: { rows: rows.length }, sha256: digest }));
  return { body, sha256: digest, fileName: `clearline-transactions-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/**
 * v4 M3b Integrations "Export CSV" (B142; brief: every table exports): the sync log the screen shows, files in and
 * journals out, newest first, with the member's entity scope (integrationsView). Finance, an Approver or an Admin
 * (merchant_export). Audited with the row count and SHA-256 only.
 */
export async function syncLogCsv(ctx: TenantContext) {
  requireExport(ctx);
  const rows = (await integrationsView(ctx)).log;
  const body = csv(syncLogCsvRows(rows));
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Sync log CSV: ${rows.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "sync_log", counts: { rows: rows.length }, sha256: digest }));
  return { body, sha256: digest, rows: rows.length, fileName: `clearline-sync-log-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}

/** The most runs one Runs "Export CSV" holds: listRuns' own cap (B144). The screen lists the newest 50. */
export const RUNS_CSV_MAX = 200;
/**
 * v4 M3b Runs "Export CSV" (B144; brief: every table exports): the newest runs of the organisation (up to RUNS_CSV_MAX,
 * the screen shows the newest 50 of the same list), newest first, with the member's entity scope (listRuns).
 * Finance, an Approver or an Admin (merchant_export). Audited with the row count and SHA-256 only.
 */
export async function runsCsv(ctx: TenantContext) {
  requireExport(ctx);
  const runs = (await listRuns(ctx, { limit: RUNS_CSV_MAX })).runs;
  const body = csv(runsCsvRows(runs));
  const digest = sha256(body);
  await withTenant({ userId: ctx.userId, orgId: ctx.orgId }, (tx) => serverAudit(tx, ctx, "merchant_results_exported", "organization", ctx.orgId, `Runs CSV: ${runs.length} row(s) (sha256 ${digest.slice(0, 12)}…)`,
    { format: "csv", scope: "runs", counts: { rows: runs.length }, sha256: digest }));
  return { body, sha256: digest, rows: runs.length, fileName: `clearline-runs-${ctx.orgSlug}-${new Date().toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
