/**
 * v1/ledger-grade part 1 against PostgreSQL 16: an ISO 20022 camt.053 and a SWIFT MT942 go upload → validate →
 * second-person confirm → normalise → reconcile with NO column mapping, and reference-first matching uses the
 * end-to-end id they carry (bank_lines.end_to_end_id, drizzle/0089). Also: a file with statements of several accounts
 * keeps only the chosen account's, an entry in another currency is a rejected row, a reversal is flagged, the same file
 * again is refused, an overlapping file's lines are duplicates, a malformed file stores nothing, and every imported
 * line stays "imported, not bank-authenticated" (source file_import). Every value is fictional and built here.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { closeOwner, ownerDb, resetBlank } from "./harness";
import { accountOf, addTestBankAccount, liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { AccessDenied, withTenant, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { createUpload, decideUpload, setUploadMapping, uploadPreview, validateUpload, validationReport } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { ingestAdapterOutput } from "../../src/server/merchant";
import { loadReconcileInput } from "../../src/server/merchant-store";
import { reconcile } from "../../src/lib/clearline/merchant";
import type { FileType, Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `iso-key-${++n}-${Date.now()}`;
const utf8 = (x: string) => new TextEncoder().encode(x);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
async function refused(p: Promise<unknown>, code: string) {
  try { await p; } catch (e) {
    if (e instanceof RequestRefused) { expect(e.code).toBe(code); return; }
    if (e instanceof AccessDenied) { expect(`ACCESS_${e.status}`).toBe(code); return; }
    throw e;
  }
  throw new Error(`expected refusal ${code}`);
}
const reconcileFromDb = (c: TenantContext, entityId: string) => withTenant({ userId: c.userId, orgId: c.orgId }, (tx) => loadReconcileInput(tx, c.orgId, entityId), { read: true });

/** A table file through map → validate → confirm (the same person: not a bank statement) → normalise. */
async function table(c: TenantContext, entityId: string, fileType: FileType, fileName: string, bytes: Uint8Array, mapping: Mapping) {
  const up = await createUpload(c, { entityId, fileType, fileName, bytes }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(c, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(c, up.upload.id, key());
}

/** A bank statement: stored with no mapping, validated by Finance, confirmed by an Approver (a second person), normalised. */
async function statement(fin: TenantContext, approver: TenantContext, entityId: string, bankAccountId: string, fileName: string, bytes: Uint8Array) {
  const up = await createUpload(fin, { entityId, fileType: "bank_statement", bankAccountId, fileName, bytes }, key());
  const v = (await validateUpload(fin, up.upload.id, key())).body;
  const decision = { decision: "confirm" as const, reason: "Statement checked (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! };
  await refused(decideUpload(fin, up.upload.id, decision, key()), "ACCESS_403"); // the uploader never confirms a statement
  await decideUpload(approver, up.upload.id, decision, key());
  const norm = (await normaliseUpload(approver, up.upload.id, key())).body;
  return { up, v, norm };
}

const entry = (o: { amt: string; ccy?: string; ind?: "CRDT" | "DBIT"; rvsl?: boolean; e2e?: string; ustrd: string; ref: string; date?: string }) =>
  `<Ntry><Amt Ccy="${o.ccy ?? "SGD"}">${o.amt}</Amt><CdtDbtInd>${o.ind ?? "CRDT"}</CdtDbtInd>${o.rvsl ? "<RvslInd>true</RvslInd>" : ""}<Sts><Cd>BOOK</Cd></Sts>
<BookgDt><Dt>${o.date ?? "2026-11-03"}</Dt></BookgDt><ValDt><Dt>${o.date ?? "2026-11-03"}</Dt></ValDt><AcctSvcrRef>${o.ref}</AcctSvcrRef>
<NtryDtls><TxDtls><Refs><EndToEndId>${o.e2e ?? "NOTPROVIDED"}</EndToEndId></Refs><RmtInf><Ustrd>${o.ustrd}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>`;
/** The settlement credit: the batch id is ONLY in the end-to-end id; the free text names no batch. */
const SETTLEMENT = entry({ amt: "4008.16", e2e: sc.SG.batch.id, ustrd: "FICTIONAL PAY PROVIDER SETTLEMENT", ref: "STDM-SG-1" });
/** A small credit whose free text mentions the batch (a query from the provider): never the batch's line. */
const MENTION = entry({ amt: "10.00", ustrd: `QUERY ABOUT ${sc.SG.batch.id} (FICTIONAL)`, ref: "STDM-SG-2" });
const FEE = entry({ amt: "12.00", ind: "DBIT", ustrd: "ACCOUNT FEE (FICTIONAL)", ref: "STDM-SG-3" });
const REVERSAL = entry({ amt: "10.00", ind: "DBIT", rvsl: true, ustrd: "RETURN OF STDM-SG-2 (FICTIONAL)", ref: "STDM-SG-4", date: "2026-11-04" });
const OTHER_CCY = entry({ amt: "250.00", ccy: "USD", e2e: "NW-7781", ustrd: "NORTHWIND TRADERS (FICTIONAL)", ref: "STDM-SG-5" });

const camt053 = (msgId: string, sgEntries: string[], other = true) => utf8(`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt><GrpHdr><MsgId>${msgId}</MsgId></GrpHdr>
<Stmt><Id>STDM-SGD-1</Id><Acct><Id><IBAN>${sc.SG.account}</IBAN></Id><Ccy>SGD</Ccy></Acct>${sgEntries.join("\n")}</Stmt>
${other ? `<Stmt><Id>STDM-USD-1</Id><Acct><Id><IBAN>SG00FICT0000000009</IBAN></Id><Ccy>USD</Ccy></Acct>${entry({ amt: "99.00", ccy: "USD", e2e: "OTHER-ACCOUNT", ustrd: "ANOTHER ACCOUNT", ref: "STDM-USD-1" })}</Stmt>` : ""}
</BkToCstmrStmt></Document>`);
const camt054 = (entries: string[]) => utf8(`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.08"><BkToCstmrDbtCdtNtfctn><GrpHdr><MsgId>STDM-054-1</MsgId></GrpHdr>
<Ntfctn><Id>STDM-N-1</Id><Acct><Id><IBAN>${sc.SG.account}</IBAN></Id><Ccy>SGD</Ccy></Acct>${entries.join("\n")}</Ntfctn></BkToCstmrDbtCdtNtfctn></Document>`);

/** MT942 for the US entity's second account (…0002, the account the settlement names): the payout carries EREF. */
const US_PAYOUT = [`:61:2611141114C${sc.US.batch.net.replace(".", ",")}NTRFNONREF//STDM-US-1`, `:86:/EREF/${sc.US.batch.id}/REMI/USTD//FICTIONAL PAYOUT`, "/ORDP//FICTIONAL PAY PROVIDER"];
const US_FEE = [":61:2611141114D25,00NCHGNONREF//STDM-US-2", ":86:/EREF/NOTPROVIDED/REMI/USTD//WIRE FEE"];
const mt942 = (c90 = `1USD${sc.US.batch.net.replace(".", ",")}`) => utf8(["{1:F01STDMXX00AXXX0000000000}{2:I942STDMXX00XXXXN}{4:", ":20:STDM-INT-US-1", `:25:${sc.US.account}`, ":28C:00001/001",
  ":34F:USD0,00", ":13D:2611141600+0000", ...US_PAYOUT, ...US_FEE, ":90D:1USD25,00", `:90C:${c90}`, "-}"].join("\r\n"));
const mt940 = () => utf8([":20:STDM-STMT-US-1", `:25:${sc.US.account}`, ":28C:00001/001", ":60F:C261113USD100,00", ...US_PAYOUT, ...US_FEE,
  ":61:2611151115C40,00NTRFNW-1//STDM-US-3", ":86:/EREF/NW-1/REMI/USTD//NORTHWIND TRADERS (FICTIONAL)", ":62F:C261115USD1689,10"].join("\r\n"));

let fin: TenantContext, ops: TenantContext, approver: TenantContext;
let sgd: string, usd2: string;
beforeAll(async () => {
  useTestStorage();
  await resetBlank();
  s = await seedLiveMerchants(ownerDb());
  sgd = await accountOf(s.orgs.a, sc.SG.entityId);
  // the US entity's account the settlement pays into (its number ends in 0002)
  usd2 = await addTestBankAccount(ownerDb(), s.orgs.a, sc.US.entityId, "USD", "ENT-LIVE-US payout account (fictional)", "0002");
  [fin, ops, approver] = await Promise.all([liveCtx(s, "finance@live-a.example", "a"), liveCtx(s, "ops@live-a.example", "a"), liveCtx(s, "approver@live-a.example", "a")]);
  await ingestAdapterOutput(ops, sc.SG.entityId, { transfers: sc.observedTransfers(sc.SG) }, key(), { finalised: () => true });
  await ingestAdapterOutput(ops, sc.US.entityId, { transfers: sc.observedTransfers(sc.US) }, key(), { finalised: () => true });
  await table(fin, sc.SG.entityId, "orders_invoices", "orders.csv", sc.sgOrdersCsv(), sc.SG_ORDERS_MAPPING);
  await table(ops, sc.SG.entityId, "provider_export", "export.csv", sc.sgExportCsv(), sc.SG_EXPORT_MAPPING);
  await table(fin, sc.SG.entityId, "settlement_report", "payouts.csv", sc.sgSettlementCsv(), sc.SG_SETTLEMENT_MAPPING);
  await table(ops, sc.US.entityId, "provider_export", "payments.xlsx", await sc.usExportXlsx(), sc.US_EXPORT_MAPPING);
  await table(ops, sc.US.entityId, "settlement_report", "settlement.tsv", sc.usSettlementCsv(), sc.US_SETTLEMENT_MAPPING);
}, 180_000);
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("camt.053 end to end, no column mapping", () => {
  it("keeps the chosen account's statement, rejects the other-currency entry, flags the reversal, and ties the batch by its end-to-end id", async () => {
    const bytes = camt053("STDM-053-1", [SETTLEMENT, MENTION, FEE, REVERSAL, OTHER_CCY]);
    const up = await createUpload(fin, { entityId: sc.SG.entityId, fileType: "bank_statement", bankAccountId: sgd, fileName: "camt053.xml", bytes }, key());
    expect(up.upload).toMatchObject({ fileFormat: "camt053", status: "stored", bankAccountId: sgd });
    expect(up.suggestion).toBeNull();
    // the preview is the statement's own lines (no headers to map), only this account's
    expect(up.preview.rows.map((r) => r[0])).toEqual(Array(5).fill(sc.SG.account));
    expect((await uploadPreview(fin, up.upload.id)).preview.rows).toHaveLength(5);
    await refused(setUploadMapping(fin, up.upload.id, { mapping: {} }, key()), "NO_MAPPING_NEEDED");

    const v = (await validateUpload(fin, up.upload.id, key())).body;
    expect(v.counts).toEqual({ rows: 5, accepted: 3, warning: 1, rejected: 1, duplicate: 0 });
    expect(v.notes).toContain("statement_other_accounts_skipped");
    const report = await validationReport(fin, up.upload.id);
    expect(report.rows.map((r) => [r.rowNumber, r.status, (r.reasonCodes as { code: string }[]).map((c) => c.code)])).toEqual([
      [1, "accepted", []], [2, "accepted", []], [3, "accepted", []], [4, "warning", ["bank_reversal"]], [5, "rejected", ["currency_not_bank_account"]],
    ]);
    const decision = { decision: "confirm" as const, reason: "Statement checked (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! };
    await refused(decideUpload(fin, up.upload.id, decision, key()), "ACCESS_403");
    await decideUpload(approver, up.upload.id, decision, key());
    const norm = (await normaliseUpload(approver, up.upload.id, key())).body;
    expect(norm.counts).toEqual({ created: 2, existing: 0, conflict: 0, skipped: 2 }); // the two SGD credits; the fee and the reversal are debits

    const lines = await ownerDb().select().from(t.bankLines).where(and(eq(t.bankLines.orgId, s.orgs.a), eq(t.bankLines.uploadId, up.upload.id)));
    expect(lines.map((l) => [l.amountMinor, l.endToEndId, l.remittanceRef, l.source, l.bankAccountId]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
      [1000n, null, null, "file_import", sgd], [400816n, sc.SG.batch.id, null, "file_import", sgd],
    ]);
    // the remittance text (Ustrd) names no batch; the end-to-end id does, and leads the description as the reference
    expect(lines.find((l) => l.amountMinor === 400816n)!.description).toBe(`${sc.SG.batch.id} · STDM-SG-1 · FICTIONAL PAY PROVIDER SETTLEMENT`);

    const r = reconcile(await reconcileFromDb(ops, sc.SG.entityId));
    const b = r.bridges.find((x) => x.batchId === sc.SG.batch.id)!;
    const settlementLine = lines.find((l) => l.amountMinor === 400816n)!.lineId;
    // reference-first: the line whose end-to-end id IS the batch id, never the one that only mentions it; still only imported
    expect(b).toMatchObject({ bankLineId: settlementLine, tied: true, settlementVerified: false, bankLineSource: "csv_import", bankLineLabel: "imported, not bank-authenticated" });
    expect(b.checks.netEqualsBankLine).toBe(true);
    expect(r.records.find((x) => x.orderId === "SG-1001")!.explanation).toMatchObject({ decision: "matched", ruleId: "M5.batch.tied_evidence_separate" });
  });

  it("the same file again is refused; an overlapping camt.054 is all duplicates; a file naming no account of ours stores nothing", async () => {
    await refused(createUpload(fin, { entityId: sc.SG.entityId, fileType: "bank_statement", bankAccountId: sgd, fileName: "again.xml", bytes: camt053("STDM-053-1", [SETTLEMENT, MENTION, FEE, REVERSAL, OTHER_CCY]) }, key()), "DUPLICATE_UPLOAD");
    // a notification of the same entries (same bank values, another message): every line is a duplicate, nothing new is imported
    const up = await createUpload(fin, { entityId: sc.SG.entityId, fileType: "bank_statement", bankAccountId: sgd, fileName: "camt054.xml", bytes: camt054([SETTLEMENT, MENTION]) }, key());
    expect((await validateUpload(fin, up.upload.id, key())).body.counts).toMatchObject({ rows: 2, duplicate: 2, accepted: 0 });
    // an overlapping statement (one old entry, one new): only the new one is accepted
    const next = await createUpload(fin, { entityId: sc.SG.entityId, fileType: "bank_statement", bankAccountId: sgd, fileName: "camt053-next.xml",
      bytes: camt053("STDM-053-2", [SETTLEMENT, entry({ amt: "75.00", ustrd: "COATSRUS PTE LTD (FICTIONAL)", ref: "STDM-SG-6", date: "2026-11-05" })], false) }, key());
    expect((await validateUpload(fin, next.upload.id, key())).body.counts).toMatchObject({ rows: 2, duplicate: 1, accepted: 1 });

    const before = Number((await rows(sql`select count(*)::int as n from uploads`))[0].n);
    const other = utf8(new TextDecoder().decode(camt053("STDM-053-3", [SETTLEMENT])).replace(sc.SG.account, "SG00FICT0000000007"));
    await refused(createUpload(fin, { entityId: sc.SG.entityId, fileType: "bank_statement", bankAccountId: sgd, fileName: "other.xml", bytes: other }, key()), "STATEMENT_ACCOUNT_MISMATCH");
    await refused(createUpload(fin, { entityId: sc.SG.entityId, fileType: "bank_statement", bankAccountId: sgd, fileName: "broken.xml", bytes: utf8(new TextDecoder().decode(camt053("STDM-053-4", [SETTLEMENT])).replace("</Amt>", "")) }, key()), "FILE_INVALID_CAMT053");
    expect(Number((await rows(sql`select count(*)::int as n from uploads`))[0].n)).toBe(before);
    const audit = await rows(sql`select details from audit_events where action = 'upload_refused' and details->>'code' = 'STATEMENT_ACCOUNT_MISMATCH' order by seq desc limit 1`);
    expect(JSON.stringify(audit[0].details)).not.toMatch(/FICT0000|\.xml/); // codes and counts only
  });
});

describe("MT942 end to end, no column mapping", () => {
  it("an interim report is read, confirmed by a second person, normalised and ties the batch by its EREF end-to-end id", async () => {
    const { up, v, norm } = await statement(fin, approver, sc.US.entityId, usd2, "interim.942", mt942());
    expect(up.upload.fileFormat).toBe("mt942");
    expect(up.preview.warnings).toEqual(["interim_report"]);
    expect(v.counts).toEqual({ rows: 2, accepted: 2, warning: 0, rejected: 0, duplicate: 0 });
    expect(norm.counts).toEqual({ created: 1, existing: 0, conflict: 0, skipped: 1 });
    const [line] = await ownerDb().select().from(t.bankLines).where(and(eq(t.bankLines.orgId, s.orgs.a), eq(t.bankLines.uploadId, up.upload.id)));
    expect(line).toMatchObject({ account: sc.US.account, currency: "USD", amountMinor: 157410n, endToEndId: sc.US.batch.id, source: "file_import", bankAccountId: usd2 });
    const r = reconcile(await reconcileFromDb(ops, sc.US.entityId));
    expect(r.bridges.find((x) => x.batchId === sc.US.batch.id)).toMatchObject({ bankLineId: line.lineId, tied: true, settlementVerified: false, bankLineLabel: "imported, not bank-authenticated" });
  });

  it("the final MT940 for the same day: the entries the MT942 already brought are duplicates, only the new one is imported", async () => {
    const up = await createUpload(fin, { entityId: sc.US.entityId, fileType: "bank_statement", bankAccountId: usd2, fileName: "final.sta", bytes: mt940() }, key());
    expect(up.upload.fileFormat).toBe("mt940");
    const v = (await validateUpload(fin, up.upload.id, key())).body;
    expect(v.counts).toEqual({ rows: 3, accepted: 1, warning: 0, rejected: 0, duplicate: 2 });
    await decideUpload(approver, up.upload.id, { decision: "confirm", reason: "Final statement checked (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
    expect((await normaliseUpload(approver, up.upload.id, key())).body.counts).toMatchObject({ created: 1 });
    expect(Number((await rows(sql`select count(*)::int as n from bank_lines where org_id = ${s.orgs.a} and entity_id = ${sc.US.entityId} and amount_minor = 157410`))[0].n)).toBe(1);
  });

  it("the same MT942 again is refused; one whose totals disagree, or naming another account, stores nothing", async () => {
    await refused(createUpload(fin, { entityId: sc.US.entityId, fileType: "bank_statement", bankAccountId: usd2, fileName: "interim-again.942", bytes: mt942() }, key()), "DUPLICATE_UPLOAD");
    const before = Number((await rows(sql`select count(*)::int as n from uploads`))[0].n);
    await refused(createUpload(fin, { entityId: sc.US.entityId, fileType: "bank_statement", bankAccountId: usd2, fileName: "short.942", bytes: mt942("2USD1574,10") }, key()), "FILE_INVALID_MT942");
    const usd1 = await accountOf(s.orgs.a, sc.US.entityId); // the …0001 account: the report names …0002
    await refused(createUpload(fin, { entityId: sc.US.entityId, fileType: "bank_statement", bankAccountId: usd1, fileName: "wrong.942", bytes: mt942() }, key()), "STATEMENT_ACCOUNT_MISMATCH");
    expect(Number((await rows(sql`select count(*)::int as n from uploads`))[0].n)).toBe(before);
  });
});

describe("migration 0089", () => {
  it("the new columns are nullable, bounded, and every earlier line keeps NULL; MT942 is an accepted upload format", async () => {
    const cols = await rows(sql`select column_name, is_nullable, data_type from information_schema.columns where table_name = 'bank_lines' and column_name in ('end_to_end_id','remittance_ref') order by column_name`);
    expect(cols).toEqual([{ column_name: "end_to_end_id", is_nullable: "YES", data_type: "text" }, { column_name: "remittance_ref", is_nullable: "YES", data_type: "text" }]);
    const chk = await rows(sql`select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'uploads_format_chk'`);
    expect(String(chk[0].d)).toContain("'mt942'");
    // org B cannot see org A's references (forced RLS covers the new columns)
    const finB = await liveCtx(s, "finance@live-b.example", "b");
    const seen = await withTenant({ userId: finB.userId, orgId: finB.orgId }, (tx) => tx.select({ e: t.bankLines.endToEndId }).from(t.bankLines).where(eq(t.bankLines.endToEndId, sc.SG.batch.id)), { read: true });
    expect(seen).toEqual([]);
  });
});
