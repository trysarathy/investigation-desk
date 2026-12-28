/**
 * v1/ledger-grade part 6: documentary trade finance against a real PostgreSQL 16 (drizzle/0094). The fictional Wool
 * World trade end to end (MT700 → documents → cross-check → examiner decisions → payment links), versioned documents
 * with their sha256-v1 hashes, the examiner rules (role, never the uploader, one final decision, audited), forced RLS
 * (organisation B never reads or writes organisation A's cases, documents, findings or decisions), insert-only
 * tables, and the feature flag (off → every service and route is not found). Every value is fictional.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import { withTenant, type TenantContext } from "../../src/server/tenant";
import { AccessDenied } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { sweepOrphanFiles } from "../../src/server/uploads";
import { merchantNavFor } from "../../src/server/merchant-nav";
import {
  addTradeParty, createTradeCase, decideTradeFinding, importMt700, linkTradePayment, listTradeCases, runTradeCrossCheck, saveManualTerms, tradeCaseDetail, tradeDocumentFile, uploadTradeDocument,
} from "../../src/server/trade";
import { GET as casesGET, POST as casesPOST } from "../../src/app/api/control/merchant/trade/cases/route";
import { tradeCasesCsv } from "../../src/server/trade-cases-csv";
import { tradePaymentsCsv } from "../../src/server/trade-payments-csv";

const DIR = path.resolve(__dirname, "../../samples/trade");
const TABLES = ["trade_cases", "trade_parties", "trade_documents", "trade_lc_terms", "trade_check_runs", "trade_findings", "trade_finding_decisions", "trade_case_payments"];
let s: LiveSeed;
let fin: TenantContext, ops: TenantContext, appr: TenantContext, appr2: TenantContext, viewer: TenantContext, finB: TenantContext, apprB: TenantContext;
let n = 0;
const key = () => `trade-key-${++n}-${Date.now()}`;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const as = (c: TenantContext, orgId: string, q: ReturnType<typeof sql>) => withTenant({ userId: c.userId, orgId }, (tx) => tx.execute(q));
async function refused(p: Promise<unknown>, test: (e: unknown) => boolean) {
  try { await p; } catch (e) { expect(test(e), String((e as Error).message)).toBe(true); return; }
  throw new Error("expected a refusal");
}
const code = (c: string) => (e: unknown) => e instanceof RequestRefused && e.code === c;
const status = (st: number) => (e: unknown) => e instanceof AccessDenied && e.status === st;
async function dbRefuses(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected the database to refuse ${re}`);
}
const docSet = (name: "clean" | "planted") => readdirSync(path.join(DIR, name)).map((f) => {
  const bytes = new Uint8Array(readFileSync(path.join(DIR, name, f)));
  return { fileName: f, bytes, docType: JSON.parse(Buffer.from(bytes).toString("utf8")).type as string };
});

let caseId: string;
let otherCaseB: string;

beforeAll(async () => {
  useTestStorage(true);
  process.env.CLEARLINE_TRADE_FINANCE = "1";
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb(), "-trade");
  [fin, ops, appr, appr2, viewer, finB, apprB] = await Promise.all([
    liveCtx(s, "finance@live-a.example", "a"), liveCtx(s, "ops@live-a.example", "a"), liveCtx(s, "approver@live-a.example", "a"), liveCtx(s, "approver2@live-a.example", "a"),
    liveCtx(s, "viewer@live-a.example", "a"), liveCtx(s, "finance@live-b.example", "b"), liveCtx(s, "approver@live-b.example", "b"),
  ]);
});
afterAll(async () => { delete process.env.CLEARLINE_TRADE_FINANCE; await closeDatabase(); await closeOwner(); });

describe("the fictional Wool World trade, end to end", () => {
  it("Finance opens the case and imports the MT700: terms, parties, and the credit's file with its sha256-v1 hash", async () => {
    caseId = (await createTradeCase(fin, { reference: "WW-2026-0471", title: "Wool World → CoatsRUs, 8,000 kg wool (fictional)" }, key())).body.id;
    await refused(createTradeCase(viewer, { reference: "X-1", title: "Viewer case" }, key()), status(403));
    await refused(createTradeCase(fin, { reference: "WW-2026-0471", title: "Same reference" }, key()), code("TRADE_CASE_EXISTS"));
    const mt = new Uint8Array(readFileSync(path.join(DIR, "wool-world-mt700.txt")));
    const r = await importMt700(fin, caseId, { fileName: "wool-world-mt700.txt", bytes: mt }, key());
    expect(r.status).toBe(201);
    const d = await tradeCaseDetail(fin, caseId);
    expect(d.terms).toMatchObject({ lcNumber: "DB-LC-2026-0471", currency: "USD", amountMinor: "10000000", tolerancePlusPct: 5, presentationPeriodDays: 21, latestShipmentDate: "2026-11-15", quantity: "8000" });
    expect(d.termsMeta).toMatchObject({ version: 1, source: "mt700" });
    expect(d.parties.map((p) => p.role)).toEqual(["importer", "exporter", "issuing_bank", "advising_bank"]);
    const lc = d.documents.find((x) => x.type === "letter_of_credit")!;
    expect(lc).toMatchObject({ version: 1, sha256: sha(mt), hashAlgorithm: "sha256-v1", encrypted: true });
    // a malformed MT700 is refused with every problem, and nothing is stored
    const before = (await rows(sql`select count(*)::int as n from trade_documents`))[0].n;
    await refused(importMt700(fin, caseId, { fileName: "bad.txt", bytes: new TextEncoder().encode(":20:X\n:32B:USD1.000,00\n") }, key()), (e) => code("MT700_INVALID")(e) && /:31D:/.test((e as Error).message));
    expect((await rows(sql`select count(*)::int as n from trade_documents`))[0].n).toBe(before);
  });

  it("the CLEAN document set: zero possible discrepancies", async () => {
    for (const f of docSet("clean")) expect((await uploadTradeDocument(fin, caseId, f, key())).status).toBe(201);
    const r = await runTradeCrossCheck(fin, caseId, { presentationDate: "2026-11-25" }, key());
    expect(r.body).toMatchObject({ findings: 0, changed: true });
    // the same input again is the same run
    expect((await runTradeCrossCheck(fin, caseId, { presentationDate: "2026-11-25" }, key())).body).toMatchObject({ runId: r.body.runId, changed: false });
    expect((await tradeCaseDetail(fin, caseId)).findings).toEqual([]);
  });

  it("the PLANTED set uploaded as new versions (old kept): exactly the three planted findings", async () => {
    for (const f of docSet("planted")) {
      const clean = docSet("clean").find((x) => x.docType === f.docType)!;
      if (sha(clean.bytes) === sha(f.bytes)) {
        await refused(uploadTradeDocument(ops, caseId, f, key()), code("TRADE_DOCUMENT_UNCHANGED"));
        continue;
      }
      const r = await uploadTradeDocument(ops, caseId, f, key());
      expect(r.body).toMatchObject({ version: 2, sha256: sha(f.bytes), hashAlgorithm: "sha256-v1" });
    }
    const r = await runTradeCrossCheck(ops, caseId, { presentationDate: "2026-11-27" }, key());
    expect(r.body.findings).toBe(3);
    const d = await tradeCaseDetail(fin, caseId);
    expect(d.findings.map((f) => f.code).sort()).toEqual(["INVOICE_OVER_TOLERANCE", "LATE_SHIPMENT", "PORT_OF_DISCHARGE_MISMATCH"]);
    expect(d.findings.find((f) => f.code === "LATE_SHIPMENT")).toMatchObject({ a: { source: "lc", value: "2026-11-15" }, b: { source: "bill_of_lading", value: "2026-11-18" } });
    const bl = d.documents.filter((x) => x.type === "bill_of_lading");
    expect(bl.map((x) => [x.version, x.latest])).toEqual([[2, true], [1, false]]);
    // each version's hash is recorded and audited; a download is checked against it
    const ev = await rows(sql`select details from audit_events where org_id = ${fin.orgId} and action = 'trade_document_stored'`);
    expect(ev.length).toBe(1 + 7 + 4); // the MT700, the clean set, the four changed documents of the planted set
    for (const x of d.documents) expect(ev.some((e) => (e.details as { contentSha256: string }).contentSha256 === x.sha256 && (e.details as { hashAlgorithm: string }).hashAlgorithm === "sha256-v1")).toBe(true);
    const file = await tradeDocumentFile(fin, bl[1].id);
    expect(sha(file.bytes)).toBe(bl[1].sha256);
    const list = await listTradeCases(fin);
    expect(list[0]).toMatchObject({ reference: "WW-2026-0471", findings: 3, openFindings: 3, documents: 7, paid: "unpaid", amount: "100,000.00 USD" });
  });

  it("the examiner: an Approver accepts or rejects with a reason, once, audited; the preparer and an uploader never examine", async () => {
    const d = await tradeCaseDetail(fin, caseId);
    const [late, inv, port] = ["LATE_SHIPMENT", "INVOICE_OVER_TOLERANCE", "PORT_OF_DISCHARGE_MISMATCH"].map((c) => d.findings.find((f) => f.code === c)!);
    await refused(decideTradeFinding(fin, late.id, { decision: "accept", reason: "Preparer tries to decide" }, key()), status(403));
    await refused(decideTradeFinding(viewer, late.id, { decision: "accept", reason: "Viewer tries to decide" }, key()), status(403));
    await refused(decideTradeFinding(appr, late.id, { decision: "accept", reason: "x" }, key()), (e) => (e as Error).name === "ZodError");
    expect((await decideTradeFinding(appr, late.id, { decision: "accept", reason: "On-board notation 18 Nov is after 15 Nov (fictional)." }, key())).status).toBe(201);
    await refused(decideTradeFinding(appr2, late.id, { decision: "reject", reason: "Second decision attempt" }, key()), code("TRADE_FINDING_DECIDED"));
    expect((await decideTradeFinding(appr2, port.id, { decision: "reject", reason: "Port Klang is named as an option in an amendment (fictional)." }, key())).status).toBe(201);
    const ev = await rows(sql`select action, actor_user_id, details from audit_events where org_id = ${fin.orgId} and action in ('trade_finding_accepted', 'trade_finding_rejected') order by seq`);
    expect(ev.map((e) => [e.action, e.actor_user_id, (e.details as { code: string }).code])).toEqual([
      ["trade_finding_accepted", appr.userId, "LATE_SHIPMENT"], ["trade_finding_rejected", appr2.userId, "PORT_OF_DISCHARGE_MISMATCH"]]);
    const after = await tradeCaseDetail(viewer, caseId);
    expect(after.findings.find((f) => f.id === late.id)!.decision).toMatchObject({ decision: "accept", by: "approver (fictional)" });
    expect(after.timeline.some((t) => t.action === "trade_finding_rejected")).toBe(true);

    // a decision written as somebody else is refused by row-level security
    await dbRefuses(as(appr2, fin.orgId, sql`insert into trade_finding_decisions (org_id, case_id, finding_id, decision, reason, decided_by) values (${fin.orgId}, ${caseId}, ${inv.id}, 'accept', 'forged', ${appr.userId})`), /row-level security/);
    // an Approver who uploaded a document of the case (written here as the owner: an Approver cannot upload) never examines it
    const doc = d.documents.find((x) => x.type === "packing_list")!;
    await ownerDb().execute(sql`insert into trade_documents (org_id, case_id, doc_type, version, original_name, media_type, byte_size, content_sha256, storage_key, encrypted, fields, fields_source, uploaded_by)
      values (${fin.orgId}, ${caseId}, 'packing_list', 9, 'pl.json', 'application/json', 1, ${doc.sha256}, ${"c".repeat(32)}, true, '{}'::jsonb, 'entered', ${appr2.userId})`);
    await refused(decideTradeFinding(appr2, inv.id, { decision: "accept", reason: "Uploader tries to examine" }, key()), code("TRADE_EXAMINER_UPLOADED"));
    // ...and the database refuses it on its own (trigger), as it refuses a non-Approver
    await dbRefuses(as(appr2, fin.orgId, sql`insert into trade_finding_decisions (org_id, case_id, finding_id, decision, reason, decided_by) values (${fin.orgId}, ${caseId}, ${inv.id}, 'accept', 'direct insert', ${appr2.userId})`), /uploaded documents of this case does not examine it/);
    await dbRefuses(as(fin, fin.orgId, sql`insert into trade_finding_decisions (org_id, case_id, finding_id, decision, reason, decided_by) values (${fin.orgId}, ${caseId}, ${inv.id}, 'accept', 'direct insert', ${fin.userId})`), /only an Approver/);
    await ownerDb().execute(sql`delete from trade_documents where org_id = ${fin.orgId} and version = 9`);
  });

  it("every trade table is insert-only for the app", async () => {
    for (const tb of TABLES) {
      await dbRefuses(as(fin, fin.orgId, sql.raw(`update ${tb} set org_id = org_id`)), /permission denied/);
      await dbRefuses(as(fin, fin.orgId, sql.raw(`delete from ${tb}`)), /permission denied/);
    }
  });

  it("manual terms are a new version; parties are recorded; the cross-check uses the latest terms", async () => {
    const r = await saveManualTerms(fin, caseId, { lcNumber: "DB-LC-2026-0471", currency: "USD", amount: "110,000.00", tolerancePlusPct: 5, toleranceMinusPct: 5, expiryDate: "2027-01-10",
      latestShipmentDate: "2026-11-30", portOfLoading: "Melbourne", portOfDischarge: "Port Klang", goodsDescription: "8,000 KG AUSTRALIAN GREASY WOOL, 19 MICRON, CIF SINGAPORE INCOTERMS 2020",
      quantity: "8000", quantityUnit: "KG", requiredDocuments: ["commercial_invoice", "bill_of_lading"], partialShipmentsAllowed: false, transhipmentAllowed: false }, key());
    expect(r.body.version).toBe(2);
    await refused(saveManualTerms(fin, caseId, { currency: "USD", amount: "1.001", expiryDate: "2027-01-10" }, key()), code("TRADE_AMOUNT_INVALID"));
    await addTradeParty(fin, caseId, { role: "carrier", name: "Fictional Southern Line", country: "AU" }, key());
    const d = await tradeCaseDetail(fin, caseId);
    expect(d.termsMeta).toMatchObject({ version: 2, source: "manual", versions: 2 });
    expect(d.parties.find((p) => p.role === "carrier")).toMatchObject({ name: "Fictional Southern Line", source: "manual" });
    expect(d.terms!.presentationPeriodDays).toBe(21);
    await runTradeCrossCheck(fin, caseId, { presentationDate: "2026-11-27" }, key());
    expect((await tradeCaseDetail(fin, caseId)).findings.map((f) => f.code)).toEqual([]);
  });

  it("payments: linked bank lines in the credit's currency count (exact, with tolerance); other organisations' and missing records are refused", async () => {
    // back on the MT700's terms (USD 100,000.00 ± 5%)
    await importMt700(fin, caseId, { fileName: "wool-world-mt700-again.txt", bytes: new TextEncoder().encode(readFileSync(path.join(DIR, "wool-world-mt700.txt"), "utf8").replace(":49:WITHOUT", ":49:WITHOUT\n:78:AGAIN")) }, key());
    for (const [id, amt] of [["FICT-WW-1", 5000000n], ["FICT-WW-2", 4500001n]] as const) {
      await ownerDb().execute(sql`insert into bank_lines (org_id, line_id, account, currency, value_date, amount_minor, description, source, entity_id) values (${fin.orgId}, ${id}, 'FICT-0001', 'USD', '2026-11-28', ${amt}, 'CoatsRUs payment (fictional)', 'seed_fictional', 'ENT-LIVE-US')`);
    }
    await ownerDb().execute(sql`insert into bank_lines (org_id, line_id, account, currency, value_date, amount_minor, description, source, entity_id) values (${finB.orgId}, 'FICT-B-1', 'FICT-0002', 'USD', '2026-11-28', 100, 'B only (fictional)', 'seed_fictional', 'ENT-LIVE-AE')`);
    await linkTradePayment(fin, caseId, { kind: "bank_line", bankLineId: "FICT-WW-1" }, key());
    expect((await tradeCaseDetail(fin, caseId)).paid).toMatchObject({ state: "partly_paid", counted: 5000000n, outstanding: 4500000n });
    await linkTradePayment(fin, caseId, { kind: "bank_line", bankLineId: "FICT-WW-2" }, key());
    expect((await tradeCaseDetail(fin, caseId)).paid).toMatchObject({ state: "paid", counted: 9500001n });
    await refused(linkTradePayment(fin, caseId, { kind: "bank_line", bankLineId: "FICT-WW-1" }, key()), code("TRADE_PAYMENT_LINKED"));
    await refused(linkTradePayment(fin, caseId, { kind: "bank_line", bankLineId: "FICT-B-1" }, key()), code("TRADE_PAYMENT_NOT_FOUND"));
    await refused(linkTradePayment(fin, caseId, { kind: "payment", orderId: "NO-SUCH-ORDER" }, key()), code("TRADE_PAYMENT_NOT_FOUND"));
    await refused(linkTradePayment(appr, caseId, { kind: "bank_line", bankLineId: "FICT-WW-1" }, key()), status(403));
    const audit = await rows(sql`select count(*)::int as n from audit_events where org_id = ${fin.orgId} and action = 'trade_payment_linked'`);
    expect(audit[0].n).toBe(2);
  });

  it("payments Export CSV (B265): the page's linked records, exact amounts, read only and audited; payment ops, a viewer, a scoped member and another organisation refused", async () => {
    const before = await tradeCaseDetail(fin, caseId);
    const r = await tradePaymentsCsv(fin, caseId);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("case_reference,kind,record,shows,evidence,counted,why_not_counted,note,linked_utc,link_id");
    expect(lines.slice(1).map((l) => l.split(",")[2])).toEqual(["FICT-WW-1", "FICT-WW-2"]);
    expect(lines[2]).toContain('"45,000.01 USD"');
    expect(lines[1].split(",")[0]).toBe(before.case.reference);
    expect(r.rows).toBe(2);
    expect(await tradePaymentsCsv(appr, caseId)).toMatchObject({ rows: 2 });
    await refused(tradePaymentsCsv(ops, caseId), status(403));
    await refused(tradePaymentsCsv(viewer, caseId), status(403));
    await refused(tradePaymentsCsv({ ...fin, entityScope: ["ENT-LIVE-US"] }, caseId), status(404));
    await refused(tradePaymentsCsv(finB, caseId), status(404));
    const after = await tradeCaseDetail(fin, caseId);
    expect(after.payments).toEqual(before.payments);
    expect(after.paid).toEqual(before.paid);
    const ev = await rows(sql`select entity_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' and details->>'scope' = 'trade_payments'`);
    expect(ev.some((e) => e.entity_id === caseId && (e.details as { sha256: string }).sha256 === r.sha256)).toBe(true);
  });

  it("a linked credit in another currency than the credit's shows as not counted, with the reason, on the page and in the file (B265)", async () => {
    await ownerDb().execute(sql`insert into bank_lines (org_id, line_id, account, currency, value_date, amount_minor, description, source, entity_id) values (${fin.orgId}, 'FICT-WW-SGD', 'FICT-0003', 'SGD', '2026-11-29', 700000, 'SGD receipt (fictional)', 'seed_fictional', 'ENT-LIVE-US')`);
    const paid = (await tradeCaseDetail(fin, caseId)).paid;
    await linkTradePayment(fin, caseId, { kind: "bank_line", bankLineId: "FICT-WW-SGD" }, key());
    const d = await tradeCaseDetail(fin, caseId);
    expect(d.paid).toEqual({ ...paid, notCounted: [expect.objectContaining({ ref: "FICT-WW-SGD" })] });
    expect(d.payments.find((p) => p.ref === "FICT-WW-SGD")).toMatchObject({ counted: false, reason: "In SGD, not the credit's currency USD: not counted." });
    expect(d.payments.filter((p) => p.counted).map((p) => p.ref)).toEqual(["FICT-WW-1", "FICT-WW-2"]);
    const line = (await tradePaymentsCsv(fin, caseId)).body.trimEnd().split("\r\n").find((l) => l.includes("FICT-WW-SGD"))!;
    expect(line).toContain(`,No,"In SGD, not the credit's currency USD: not counted.",`);
  });
});

describe("row-level security: organisation B never sees or writes organisation A's trade rows", () => {
  it("B's members read none of A's rows, from B or by naming A", async () => {
    otherCaseB = (await createTradeCase(finB, { reference: "B-ONLY-1", title: "Organisation B's own case (fictional)" }, key())).body.id;
    for (const tb of TABLES) {
      const total = Number((await rows(sql.raw(`select count(*)::int as n from ${tb} where org_id = '${fin.orgId}'`)))[0].n);
      if (tb !== "trade_case_payments" || total) expect(total, tb).toBeGreaterThan(0);
      expect((await as(finB, finB.orgId, sql.raw(`select count(*)::int as n from ${tb} where org_id = '${fin.orgId}'`))).rows[0].n, tb).toBe(0);
      expect((await as(finB, fin.orgId, sql.raw(`select count(*)::int as n from ${tb}`))).rows[0].n, tb).toBe(0);
    }
    expect((await listTradeCases(finB)).map((c) => c.reference)).toEqual(["B-ONLY-1"]);
    expect((await listTradeCases(fin)).map((c) => c.reference)).toEqual(["WW-2026-0471"]);
  });
  it("B's services answer not found for A's case, document and finding", async () => {
    const d = await tradeCaseDetail(fin, caseId);
    await refused(tradeCaseDetail(finB, caseId), status(404));
    await refused(tradeDocumentFile(finB, d.documents[0].id), status(404));
    await refused(decideTradeFinding(apprB, (await rows(sql`select id from trade_findings where org_id = ${fin.orgId} limit 1`))[0].id as string, { decision: "accept", reason: "Cross-organisation attempt" }, key()), status(404));
    await refused(uploadTradeDocument(finB, caseId, docSet("clean")[0], key()), status(404));
    await refused(runTradeCrossCheck(finB, caseId, { presentationDate: null }, key()), status(404));
    await refused(tradeCaseDetail(fin, otherCaseB), status(404));
  });
  it("B cannot write into A, nor point its rows at A's case", async () => {
    await dbRefuses(as(finB, fin.orgId, sql`insert into trade_cases (org_id, reference, title, created_by) values (${fin.orgId}, 'FORGED-1', 'forged case', ${finB.userId})`), /row-level security/);
    await dbRefuses(as(finB, finB.orgId, sql`insert into trade_parties (org_id, case_id, role, name, source, created_by) values (${finB.orgId}, ${caseId}, 'carrier', 'x', 'manual', ${finB.userId})`), /foreign key|violates/);
    const fid = (await rows(sql`select id from trade_findings where org_id = ${fin.orgId} limit 1`))[0].id as string;
    await dbRefuses(as(apprB, finB.orgId, sql`insert into trade_finding_decisions (org_id, case_id, finding_id, decision, reason, decided_by) values (${finB.orgId}, ${otherCaseB}, ${fid}, 'accept', 'cross', ${apprB.userId})`), /foreign key|violates|not one of this case/);
  });
  it("Trade cases Export CSV (B190): the screen's cases and words, own organisation only, audited; payment ops and a scoped member refused", async () => {
    const list = await listTradeCases(fin);
    const r = await tradeCasesCsv(fin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("reference,title,exporter,importer,lc_number,credit_amount,currency,expiry,documents_presented,possible_discrepancies,open_discrepancies,paid,opened_utc,case_id");
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(list.map((c) => c.reference));
    expect(r.rows).toBe(list.length);
    expect(r.body).not.toContain("B-ONLY-1");
    const b = await tradeCasesCsv(finB);
    expect(b.body).toContain("B-ONLY-1");
    expect(b.body).not.toContain("WW-2026-0471");
    expect(await tradeCasesCsv(appr)).toMatchObject({ rows: list.length });
    await refused(tradeCasesCsv(ops), status(403));
    await refused(tradeCasesCsv(viewer), status(403));
    await refused(tradeCasesCsv({ ...fin, entityScope: ["ENT-LIVE-US"] }), status(404));
    const ev = await rows(sql`select details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' and details->>'scope' = 'trade_cases'`);
    expect(ev.some((e) => (e.details as { sha256: string }).sha256 === r.sha256)).toBe(true);
  });
  it("an entity-scoped member does not see trade cases; an Auditor-hidden table set; the orphan sweep keeps trade files", async () => {
    await refused(listTradeCases({ ...fin, entityScope: ["ENT-LIVE-US"] }), status(404));
    const keys = (await rows(sql`select storage_key from trade_documents where org_id = ${fin.orgId}`)).map((r) => `${fin.orgId}/${r.storage_key}`);
    const orphans: string[] = [];
    await sweepOrphanFiles(ownerDb(), new Date(Date.now() + 86_400_000), { dryRun: true, onOrphan: (f) => orphans.push(`${f.orgId}/${f.storageKey}`) });
    expect(keys.length).toBeGreaterThan(10);
    expect(orphans.filter((o) => keys.includes(o))).toEqual([]);
    const pol = await rows(sql`select tablename, count(*)::int as n from pg_policies where tablename like 'trade_%' and policyname in ('auditor_read','auditor_no_insert','auditor_no_update','auditor_no_delete') group by 1`);
    expect(pol).toHaveLength(8);
    for (const p of pol) expect(p.n).toBe(4);
    const forced = await rows(sql`select relname from pg_class where relname like 'trade\\_%' and relkind = 'r' and relrowsecurity and relforcerowsecurity`);
    expect(forced).toHaveLength(8);
  });
});

describe("the feature flag (CLEARLINE_TRADE_FINANCE)", () => {
  it("off: services, routes and the menu item are not there", async () => {
    expect(merchantNavFor(fin, "merchant").some((i) => i.label === "Trade cases")).toBe(true);
    delete process.env.CLEARLINE_TRADE_FINANCE;
    try {
      await refused(listTradeCases(fin), status(404));
      await refused(tradeCaseDetail(fin, caseId), status(404));
      await refused(tradeCasesCsv(fin), status(404));
      await refused(createTradeCase(fin, { reference: "OFF-1", title: "Flag off case" }, key()), status(404));
      expect((await casesGET(new Request("http://127.0.0.1/api/control/merchant/trade/cases"))).status).toBe(404);
      expect((await casesPOST(new Request("http://127.0.0.1/api/control/merchant/trade/cases", { method: "POST", body: "{}" }))).status).toBe(404);
      expect(merchantNavFor(fin, "merchant").some((i) => i.label === "Trade cases")).toBe(false);
    } finally { process.env.CLEARLINE_TRADE_FINANCE = "1"; }
  });
});
