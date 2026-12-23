/**
 * rc7 uploads against PostgreSQL 16 and a temporary upload folder: storage (encrypted, random keys), duplicate
 * files and rows, validation reports without cell values, second-person confirmation of bank statements (service
 * and database), merchant isolation, retention, and logs and audit rows that never contain file contents.
 * Fictional data only, built in the test.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { uploadStorage } from "../../src/server/storage";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { accountFields, liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { AccessDenied, resolveTenant, withTenant } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { grantMembership } from "../../src/server/admin";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import {
  createUpload, decideUpload, deleteUpload, getUpload, listUploads, purgeExpiredUploads, sanitiseFileName, sweepOrphanFiles, setRetentionDays, setUploadMapping, uploadPreview, validateUpload, validationReport,
} from "../../src/server/uploads";
import { saveMappingTemplate } from "../../src/server/mapping-templates";
import type { Mapping } from "../../src/lib/clearline/mapping";
import { USDT_TRON } from "../../src/lib/clearline/merchant/config";

let s: LiveSeed;
let sample: Awaited<ReturnType<typeof seedMerchantCases>>;
let dir: string;
let n = 0;
const key = () => `up-key-${++n}-${Date.now()}`;
const utf8 = (x: string) => new TextEncoder().encode(x);
const as = (userId: string, orgId: string, q: ReturnType<typeof sql>) => withTenant({ userId, orgId }, (tx) => tx.execute(q));
async function refused(p: Promise<unknown>, code: string) {
  try { await p; } catch (e) {
    if (e instanceof RequestRefused) { expect(e.code).toBe(code); return; }
    if (e instanceof AccessDenied) { expect(`ACCESS_${e.status}`).toBe(code); return; }
    throw e;
  }
  throw new Error(`expected refusal ${code}`);
}
async function dbRefuses(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected the database to refuse ${re}`);
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const tron = (i: number) => "T" + Array.from({ length: 33 }, (_, j) => B58[(i * 11 + j * 7) % 58]).join("");
const HEADER = "Order Ref,Quote,Invoice Amount,Quoted USDT,Rate,Contract,Chain,Deposit Address,Created,Expires";
const exportCsv = (ids: number[], marker = "") => [HEADER, ...ids.map((i) => `ORD-${marker}${i},Q-${i},"1,${String(i).padStart(3, "0")}.00",${750 + i}.000000,1.3500,${USDT_TRON},TRON,${tron(i)},2026-11-0${1 + (i % 8)} 10:00,2026-11-0${1 + (i % 8)} 10:30`)].join("\r\n") + "\r\n";
const MAPPING: Mapping = {
  fileType: "provider_export",
  columns: {
    order_id: { header: "Order Ref" }, quote_id: { header: "Quote" }, invoice_amount: { header: "Invoice Amount" }, currency: { constant: "SGD" }, quoted_token_amount: { header: "Quoted USDT" },
    quote_rate: { header: "Rate" }, rate_source: { constant: "provider quote" }, token_contract: { header: "Contract" }, network: { header: "Chain" }, deposit_address: { header: "Deposit Address" },
    created_at: { header: "Created", defaultUtcOffsetMinutes: 480 }, expires_at: { header: "Expires", defaultUtcOffsetMinutes: 480 },
  },
};
const BANK_CSV = "Date;Amount;Reference\n02.11.2026;5.961,24;B-FICT-001\n03.11.2026;(12,00);FEE\n";
const BANK: Mapping = { fileType: "bank_statement", columns: { bank_account: { constant: "ACC-FICTIONAL-1" }, value_date: { header: "Date", dateFormat: "dmy" }, currency: { constant: "SGD" }, amount: { header: "Amount", decimalSeparator: "," }, reference: { header: "Reference" } } };

async function uploadAndValidate(email: string, fileType: "provider_export" | "bank_statement", bytes: Uint8Array, mapping: Mapping, entityId = "ENT-LIVE-SG") {
  const c = await liveCtx(s, email, "a");
  const up = await createUpload(c, { entityId, fileType, fileName: `${fileType}.csv`, bytes, ...(await accountFields(c, entityId, fileType)) }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  return { up, validated: (await validateUpload(c, up.upload.id, key())).body };
}

beforeAll(async () => {
  dir = useTestStorage(true);
  await resetAndSeed();
  sample = await seedMerchantCases(ownerDb(), { password: "fictional-test-pass-01" });
  s = await seedLiveMerchants(ownerDb());
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("storing an upload", () => {
  it("stores the file encrypted under a random key in the merchant's folder, and returns a preview and suggestions", async () => {
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    const r = await createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "../../etc/Export Nov\u0000.csv", bytes: utf8(exportCsv(Array.from({ length: 25 }, (_, i) => i + 1))) }, key());
    expect(r).toMatchObject({ status: 201, label: "Your data", upload: { status: "stored", fileFormat: "csv", encrypted: true, originalName: "Export Nov.csv", counts: { rows: 0 } } });
    expect(r.preview.rows).toHaveLength(20);
    expect(r.preview.totalRows).toBe(25);
    expect(r.suggestion?.suggestion.proposal.order_id).toEqual({ header: "Order Ref" });
    const [row] = await ownerDb().select().from(t.uploads).where(eq(t.uploads.id, r.upload.id));
    const file = path.join(dir, s.orgs.a, row.storageKey!);
    expect(readdirSync(path.join(dir, s.orgs.a))).toEqual([row.storageKey]);
    expect(readFileSync(file).includes(Buffer.from("ORD-1"))).toBe(false);
    expect(row.deleteAfter.getTime() - row.createdAt.getTime()).toBeGreaterThan(89 * 86_400_000);
    expect((await uploadPreview(await liveCtx(s, "viewer@live-a.example", "a"), r.upload.id)).preview.headers[0]).toBe("Order Ref");
  });
  it("refuses a duplicate file, a sample organisation, an unreadable file, and roles that do not upload", async () => {
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    await refused(createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "again.csv", bytes: utf8(exportCsv(Array.from({ length: 25 }, (_, i) => i + 1))) }, key()), "DUPLICATE_UPLOAD");
    // the same file for another entity is a different upload
    expect((await createUpload(fin, { entityId: "ENT-LIVE-US", fileType: "provider_export", fileName: "x.csv", bytes: utf8(exportCsv([1])) }, key())).status).toBe(201);
    const sampleFin = await resolveTenant({ userId: sample.users["finance@straits-demo.example"], name: "f", email: "f" }, MERCHANT_SEED_ORGS.sg.slug);
    await refused(createUpload(sampleFin, { entityId: "ENT-SG-01", fileType: "provider_export", fileName: "x.csv", bytes: utf8(exportCsv([1])) }, key()), "SAMPLE_ORGANISATION");
    await dbRefuses(as(sampleFin.userId, sampleFin.orgId, sql`insert into uploads (org_id, entity_id, file_type, file_format, original_name, byte_size, content_sha256, encrypted, uploaded_by, delete_after)
      values (${sampleFin.orgId}, 'ENT-SG-01', 'provider_export', 'csv', 'x', 1, ${"a".repeat(64)}, false, ${sampleFin.userId}, now())`), /live merchant/);
    await refused(createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "x.pdf", bytes: utf8("%PDF-1.4 fictional") }, key()), "FILE_UNSUPPORTED_FILE");
    await refused(createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "x.csv", bytes: new Uint8Array(0) }, key()), "FILE_FILE_EMPTY");
    await refused(createUpload(fin, { entityId: "ENT-NOPE", fileType: "provider_export", fileName: "x.csv", bytes: utf8(exportCsv([77])) }, key()), "ACCESS_404");
    for (const e of ["viewer@live-a.example", "approver@live-a.example", "admin@live-a.example"]) {
      await refused(createUpload(await liveCtx(s, e, "a"), { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "x.csv", bytes: utf8(exportCsv([88])) }, key()), "ACCESS_403");
    }
  });
});

describe("a JSON file with several lists (rc7 blind test, generic)", () => {
  // an invoicing export with two lists and nested totals: a generic shape, not any provider's format (fictional)
  const FILE = utf8(JSON.stringify({ exported: "2026-11-30", invoices: [{ no: "INV-J1", total: { amount: "10.00", ccy: "SGD" } }, { no: "INV-J2", total: { amount: "5.50", ccy: "SGD" } }], refunds: [{ no: "RF-J1", of: "INV-J1", amount: "1.00" }] }));
  const ORDERS: Mapping = { fileType: "orders_invoices", columns: { order_id: { header: "no" }, invoice_amount: { header: "total.amount" }, currency: { header: "total.ccy" } } };
  it("is refused with its lists named; uploaded again with the chosen list, which is kept as a file fact the database will not change", async () => {
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    let err: unknown;
    try { await createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "orders_invoices", fileName: "invoices.json", bytes: FILE }, key()); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(RequestRefused);
    expect(err).toMatchObject({ status: 422, code: "FILE_JSON_LIST_CHOICE", choices: ["invoices", "refunds"] });
    expect(await ownerDb().select().from(t.uploads).where(and(eq(t.uploads.orgId, s.orgs.a), eq(t.uploads.originalName, "invoices.json")))).toEqual([]);
    await refused(createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "orders_invoices", fileName: "invoices.json", bytes: FILE, jsonList: "payments" }, key()), "FILE_JSON_LIST_CHOICE");
    await refused(createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "orders_invoices", fileName: "x.csv", bytes: utf8("Order,Amount\nA,1\n"), jsonList: "invoices" }, key()), "JSON_LIST_NOT_JSON");
    const up = await createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "orders_invoices", fileName: "invoices.json", bytes: FILE, jsonList: "invoices" }, key());
    expect(up).toMatchObject({ status: 201, upload: { fileFormat: "json", jsonList: "invoices" }, preview: { headers: ["no", "total.amount", "total.ccy"], totalRows: 2, list: "invoices", lists: ["invoices", "refunds"] } });
    expect((await uploadPreview(fin, up.upload.id)).preview).toMatchObject({ list: "invoices", totalRows: 2 });
    await setUploadMapping(fin, up.upload.id, { mapping: ORDERS }, key());
    expect((await validateUpload(fin, up.upload.id, key())).body.counts).toMatchObject({ rows: 2, accepted: 2, rejected: 0 });
    // the other list of the same file is another file type's upload; the same file, type and entity again is a duplicate
    await refused(createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "orders_invoices", fileName: "invoices.json", bytes: FILE, jsonList: "refunds" }, key()), "DUPLICATE_UPLOAD");
    await dbRefuses(ownerDb().execute(sql`update uploads set status = 'mapped', json_list = 'refunds' where id = ${up.upload.id}`), /file facts are immutable/);
    await dbRefuses(ownerDb().execute(sql`insert into uploads (org_id, entity_id, file_type, file_format, original_name, byte_size, content_sha256, encrypted, uploaded_by, delete_after, json_list)
      values (${s.orgs.a}, 'ENT-LIVE-SG', 'orders_invoices', 'csv', 'x', 1, ${"b".repeat(64)}, false, ${s.users["finance@live-a.example"]}, now(), 'invoices')`), /uploads_json_list_chk/);
  });
});

describe("mapping and validation", () => {
  it("validates rows with reason codes, and marks rows already in another upload as duplicates", async () => {
    const { up, validated } = await uploadAndValidate("ops@live-a.example", "provider_export", utf8(exportCsv([101, 102, 103]).replace("Q-102,", "Q-102 ,").replace("1.3500,", "abc,")), MAPPING);
    expect(validated).toMatchObject({ status: "validated", counts: { rows: 3, accepted: 2, rejected: 1, duplicate: 0 } });
    const report = await validationReport(await liveCtx(s, "viewer@live-a.example", "a"), up.upload.id, { status: "rejected" });
    expect(report.rows).toEqual([{ rowNumber: 2, status: "rejected", reasonCodes: [{ field: "quote_rate", code: "amount_not_a_number", level: "error" }], targetRef: null }]);
    const second = await uploadAndValidate("ops@live-a.example", "provider_export", utf8(exportCsv([102, 103, 104])), MAPPING);
    expect(second.validated.counts).toEqual({ rows: 3, accepted: 1, rejected: 0, warning: 0, duplicate: 2 });
    // using a template records its id and version
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    const tpl = (await saveMappingTemplate(fin, { fileType: "provider_export", name: "Export", headers: HEADER.split(","), mapping: MAPPING }, key())).body;
    const mapped = (await setUploadMapping(fin, second.up.upload.id, { templateId: tpl.id }, key())).body;
    expect(mapped).toMatchObject({ status: "mapped", templateId: tpl.id, templateVersion: 1, counts: { rows: 0 } });
    expect((await validateUpload(fin, second.up.upload.id, key())).body.counts.duplicate).toBe(2);
  });
  it("SECURITY: merchant B and a provider cannot see or use merchant A's uploads", async () => {
    const [u] = (await listUploads(await liveCtx(s, "finance@live-a.example", "a"))).uploads;
    const b = await liveCtx(s, "finance@live-b.example", "b");
    expect((await listUploads(b)).uploads).toEqual([]);
    await refused(getUpload(b, u.id), "ACCESS_404");
    await refused(uploadPreview(b, u.id), "ACCESS_404");
    await refused(validateUpload(b, u.id, key()), "ACCESS_404");
    for (const table of ["uploads", "upload_rows"]) expect((await as(b.userId, s.orgs.a, sql.raw(`select count(*)::int as n from ${table}`))).rows[0].n, table).toBe(0);
    const p = await liveCtx(s, "admin@provider-a.example", "providerA");
    await refused(listUploads(p), "ACCESS_403");
    expect((await as(p.userId, p.orgId, sql`select count(*)::int as n from uploads`)).rows[0].n).toBe(0);
  });
});

describe("confirmation", () => {
  it("SECURITY: a bank statement is confirmed only by an approver who did not upload it (service and database)", async () => {
    const { up, validated } = await uploadAndValidate("finance@live-a.example", "bank_statement", utf8(BANK_CSV), BANK);
    expect(validated.counts).toMatchObject({ accepted: 2 });
    const decision = { decision: "confirm" as const, reason: "Statement checked (fictional)", contentSha256: validated.contentSha256, rowsSha256: validated.rowsSha256! };
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    await refused(decideUpload(fin, up.upload.id, decision, key()), "ACCESS_403");
    await dbRefuses(as(fin.userId, fin.orgId, sql`update uploads set status = 'confirmed', confirmed_by = ${fin.userId}, confirmed_at = now() where id = ${up.upload.id}`), /maker-checker|uploads_confirmer_chk/);
    // even as an approver, the uploader cannot confirm
    await grantMembership(ownerDb(), { orgSlug: s.slugs.a, email: "finance@live-a.example", role: "approver" });
    try {
      await refused(decideUpload(await liveCtx(s, "finance@live-a.example", "a"), up.upload.id, decision, key()), "MAKER_CANNOT_CONFIRM");
      await dbRefuses(as(fin.userId, fin.orgId, sql`update uploads set status = 'confirmed', confirmed_by = ${fin.userId}, confirmed_at = now() where id = ${up.upload.id}`), /maker-checker|uploads_confirmer_chk/);
    } finally { await grantMembership(ownerDb(), { orgSlug: s.slugs.a, email: "finance@live-a.example", role: "finance" }); }
    const approver = await liveCtx(s, "approver@live-a.example", "a");
    await dbRefuses(as(approver.userId, approver.orgId, sql`update uploads set status = 'confirmed', confirmed_by = ${s.users["approver2@live-a.example"]} where id = ${up.upload.id}`), /signed-in user/);
    await refused(decideUpload(approver, up.upload.id, { ...decision, rowsSha256: "0".repeat(64) }, key()), "VERSION_MISMATCH");
    expect((await decideUpload(approver, up.upload.id, decision, key())).body).toMatchObject({ status: "confirmed", confirmedBy: approver.userId });
    // a confirmed upload's validation and file facts never change, and the app cannot delete it
    await dbRefuses(as(fin.userId, fin.orgId, sql`update uploads set rows_sha256 = ${"1".repeat(64)} where id = ${up.upload.id}`), /immutable/);
    await dbRefuses(as(fin.userId, fin.orgId, sql`update uploads set original_name = 'x' where id = ${up.upload.id}`), /immutable/);
    await dbRefuses(as(fin.userId, fin.orgId, sql`delete from upload_rows where upload_id = ${up.upload.id}`), /kept until retention/);
    await refused(deleteUpload(fin, up.upload.id, key()), "UPLOAD_CONFIRMED");
    await dbRefuses(as(fin.userId, fin.orgId, sql`update uploads set status = 'normalised' where id = ${(await listUploads(fin)).uploads[0].id}`), /cannot go from/);
  });
  it("other files are confirmed by Finance or Payment Operations, including the uploader", async () => {
    const { up, validated } = await uploadAndValidate("ops@live-a.example", "provider_export", utf8(exportCsv([201, 202])), MAPPING);
    const ops = await liveCtx(s, "ops@live-a.example", "a");
    await refused(decideUpload(await liveCtx(s, "viewer@live-a.example", "a"), up.upload.id, { decision: "confirm", reason: "ok (fictional)", contentSha256: validated.contentSha256, rowsSha256: validated.rowsSha256! }, key()), "ACCESS_403");
    expect((await decideUpload(ops, up.upload.id, { decision: "confirm", reason: "Mapping checked (fictional)", contentSha256: validated.contentSha256, rowsSha256: validated.rowsSha256! }, key())).body.status).toBe("confirmed");
  });
});

describe("retention", () => {
  it("only an Admin sets the period; purge removes the file and validation rows and keeps an audit of counts", async () => {
    await refused(setRetentionDays(await liveCtx(s, "finance@live-a.example", "a"), 30, key()), "ACCESS_403");
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    await dbRefuses(as(fin.userId, fin.orgId, sql`insert into merchant_data_settings (org_id, retention_days, updated_by) values (${fin.orgId}, 1, ${fin.userId})`), /set by an Admin/);
    expect((await setRetentionDays(await liveCtx(s, "admin@live-a.example", "a"), 30, key())).body).toEqual({ retentionDays: 30 });
    const { up } = await uploadAndValidate("finance@live-a.example", "provider_export", utf8(exportCsv([301, 302])), MAPPING);
    const [row] = await ownerDb().select().from(t.uploads).where(eq(t.uploads.id, up.upload.id));
    expect(Math.round((row.deleteAfter.getTime() - row.createdAt.getTime()) / 86_400_000)).toBe(30);
    const file = path.join(dir, s.orgs.a, row.storageKey!);
    expect(existsSync(file)).toBe(true);
    const purged = await purgeExpiredUploads(ownerDb(), new Date(row.deleteAfter.getTime() + 1));
    expect(purged.uploads).toBeGreaterThanOrEqual(1);
    expect(existsSync(file)).toBe(false);
    const [after] = await ownerDb().select().from(t.uploads).where(eq(t.uploads.id, up.upload.id));
    expect(after).toMatchObject({ status: "deleted", storageKey: null });
    expect(await ownerDb().select().from(t.uploadRows).where(eq(t.uploadRows.uploadId, up.upload.id))).toEqual([]);
    const audit = await ownerDb().select().from(t.auditEvents).where(and(eq(t.auditEvents.action, "upload_purged"), eq(t.auditEvents.entityId, up.upload.id)));
    expect(audit[0].details).toMatchObject({ uploadId: up.upload.id, fileRemoved: true, validationRows: 2 });
    await refused(getUpload(fin, up.upload.id), "ACCESS_404");
    // a purged file may be uploaded again
    expect((await createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "again.csv", bytes: utf8(exportCsv([301, 302])) }, key())).status).toBe(201);
  });
});

describe("SECURITY: logs and audit never contain file contents", () => {
  const MARKER = "ZQX-FICTIONAL-MARKER-4471";
  let captured: string[] = [];
  beforeEach(() => {
    captured = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { captured.push(a.map(String).join(" ")); });
  });
  afterEach(() => vi.restoreAllMocks());
  it("a file holding a distinctive marker leaves no trace of it outside upload storage", async () => {
    const bytes = utf8(exportCsv([401, 402, 403], MARKER).replace(`${tron(402)}`, `${MARKER}`));
    const { up, validated } = await uploadAndValidate("finance@live-a.example", "provider_export", bytes, MAPPING);
    expect(validated.counts).toMatchObject({ accepted: 2, rejected: 1 });
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    await validationReport(fin, up.upload.id);
    await uploadPreview(fin, up.upload.id);
    await refused(createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "bad.json", bytes: utf8(`[{"a": "${MARKER}" ]`) }, key()), "FILE_INVALID_JSON");
    await decideUpload(fin, up.upload.id, { decision: "confirm", reason: "Checked (fictional)", contentSha256: validated.contentSha256, rowsSha256: validated.rowsSha256! }, key());
    expect(captured.join("\n")).not.toContain(MARKER);
    for (const table of ["audit_events", "idempotency_records", "uploads", "upload_rows", "mapping_templates"]) {
      const dump = await ownerDb().execute(sql.raw(`select coalesce(string_agg(x::text, ''), '') as dump from ${table} x`));
      expect(String(dump.rows[0].dump), table).not.toContain(MARKER);
    }
    for (const f of readdirSync(path.join(dir, s.orgs.a))) expect(readFileSync(path.join(dir, s.orgs.a, f)).includes(Buffer.from(MARKER))).toBe(false);
  });
});

describe("file names", () => {
  it("are display names only: no path, no control characters, at most 120 characters", () => {
    expect(sanitiseFileName("C:\\Users\\x\\Statement Nov.xlsx")).toBe("Statement Nov.xlsx");
    expect(sanitiseFileName("..")).toBe("upload");
    expect(sanitiseFileName(`${"a".repeat(300)}.csv`)).toHaveLength(120);
    expect(sanitiseFileName(`${"a".repeat(300)}.csv`).endsWith(".csv")).toBe(true);
  });
});

describe("SECURITY: orphaned files (rc8)", () => {
  const filesOf = (org: string) => { try { return readdirSync(path.join(dir, org)).sort(); } catch { return []; } };
  const age = (file: string, minutes: number) => { const t0 = new Date(Date.now() - minutes * 60_000); utimesSync(file, t0, t0); };
  const failing = async (ddl: string, drop: string, run: () => Promise<unknown>) => {
    await ownerDb().execute(sql.raw(ddl));
    try { return await run().then(() => "stored", (e: Error & { cause?: Error }) => `${e.message} ${e.cause?.message ?? ""}`); }
    finally { await ownerDb().execute(sql.raw(drop)); }
  };

  it("a database failure after the file was written leaves no file: at commit, and in the audit write", async () => {
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    const before = filesOf(s.orgs.a);
    const rowsBefore = (await ownerDb().select().from(t.uploads).where(eq(t.uploads.orgId, s.orgs.a))).length;
    // 1. the commit fails (a deferred check raised only at COMMIT, after the insert and the audit succeeded)
    const atCommit = await failing(`CREATE FUNCTION rc8_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'forced failure at commit (test)'; END $$;
      CREATE CONSTRAINT TRIGGER rc8_fail_commit AFTER INSERT ON uploads DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION rc8_fail();`,
    "DROP TRIGGER rc8_fail_commit ON uploads; DROP FUNCTION rc8_fail();",
    () => createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "commit-fails.csv", bytes: utf8(exportCsv([501, 502])) }, key()));
    expect(atCommit).toMatch(/forced failure at commit/);
    expect(filesOf(s.orgs.a)).toEqual(before);
    // 2. the audit write fails (after the insert of the upload row)
    const inAudit = await failing(`CREATE FUNCTION rc8_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action = 'upload_stored' THEN RAISE EXCEPTION 'forced audit failure (test)'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER rc8_fail_audit BEFORE INSERT ON audit_events FOR EACH ROW EXECUTE FUNCTION rc8_fail();`,
    "DROP TRIGGER rc8_fail_audit ON audit_events; DROP FUNCTION rc8_fail();",
    () => createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "audit-fails.csv", bytes: utf8(exportCsv([503, 504])) }, key()));
    expect(inAudit).toMatch(/forced audit failure/);
    expect(filesOf(s.orgs.a)).toEqual(before);
    expect((await ownerDb().select().from(t.uploads).where(eq(t.uploads.orgId, s.orgs.a))).length).toBe(rowsBefore);
    // and the same file then uploads normally
    expect((await createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "commit-fails.csv", bytes: utf8(exportCsv([501, 502])) }, key())).status).toBe(201);
    expect(filesOf(s.orgs.a).length).toBe(before.length + 1);
  });

  it("the sweep removes old files no row names, and never a file that has a row; logs carry ids and counts only", async () => {
    const MARKER = "ZQX-ORPHAN-MARKER-7713";
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    const kept = await createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: `${MARKER}.csv`, bytes: utf8(exportCsv([601, 602], MARKER)) }, key());
    const [row] = await ownerDb().select().from(t.uploads).where(eq(t.uploads.id, kept.upload.id));
    const keptFile = path.join(dir, s.orgs.a, row.storageKey!);
    age(keptFile, 24 * 60); // a day old, and still named by its row
    const store = uploadStorage();
    const oldOrphan = await store.put(s.orgs.a, utf8(MARKER));
    age(path.join(dir, s.orgs.a, oldOrphan.storageKey), 120);
    const newOrphan = await store.put(s.orgs.a, utf8(MARKER));
    age(path.join(dir, s.orgs.a, newOrphan.storageKey), 10);
    // a file in merchant B's folder under merchant A's row key is not A's file: no row names (B, key)
    const misplaced = path.join(dir, s.orgs.b, row.storageKey!);
    mkdirSync(path.dirname(misplaced), { recursive: true });
    writeFileSync(misplaced, "CLU0x");
    age(misplaced, 120);
    const partial = path.join(dir, s.orgs.a, `${"ab".repeat(16)}.tmp`);
    writeFileSync(partial, "CLU0partial");
    age(partial, 120);
    const named = (await ownerDb().select({ o: t.uploads.orgId, k: t.uploads.storageKey }).from(t.uploads).where(sql`${t.uploads.storageKey} is not null`)).length;
    const lines: unknown[] = [];
    const captured: string[] = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { captured.push(a.map(String).join(" ")); });
    let r;
    try { r = await sweepOrphanFiles(ownerDb(), new Date(), { log: (l) => lines.push(l) }); } finally { vi.restoreAllMocks(); }
    expect(r).toEqual({ scanned: named + 4, removed: 2, partialRemoved: 1, kept: named, tooRecent: 1 });
    expect(existsSync(keptFile)).toBe(true);
    expect((await uploadPreview(fin, kept.upload.id)).preview.rows.length).toBeGreaterThan(0); // still readable
    expect(existsSync(path.join(dir, s.orgs.a, oldOrphan.storageKey))).toBe(false);
    expect(existsSync(path.join(dir, s.orgs.a, newOrphan.storageKey))).toBe(true); // younger than 60 minutes
    expect(existsSync(misplaced)).toBe(false);
    expect(existsSync(partial)).toBe(false);
    // every row-named file is still there
    for (const u of await ownerDb().select().from(t.uploads).where(sql`${t.uploads.storageKey} is not null`)) expect(existsSync(path.join(dir, u.orgId, u.storageKey!)), u.id).toBe(true);
    expect(lines).toHaveLength(3);
    for (const l of lines) {
      expect(Object.keys(l as object).sort()).toEqual(["event", "orgId", "partial", "storageKey"]);
      expect(JSON.stringify(l)).toMatch(/^\{"event":"orphan_file_removed","orgId":"[0-9a-f-]{36}","storageKey":"[0-9a-f]{32}","partial":(true|false)\}$/);
    }
    expect(captured).toEqual([]);
    expect(JSON.stringify([r, lines])).not.toContain(MARKER);
    // a second sweep finds nothing more to remove; a sweep age under 5 minutes is refused
    expect(await sweepOrphanFiles(ownerDb(), new Date())).toMatchObject({ removed: 0, partialRemoved: 0, tooRecent: 1 });
    await expect(sweepOrphanFiles(ownerDb(), new Date(), { olderThanMinutes: 1 })).rejects.toThrow(/younger than 5 minutes/);
  });
});

describe("Uploads Export CSV (B147)", () => {
  it("holds the screen's list in its order, scoped like the screen, and is audited", async () => {
    const { uploadsOverview } = await import("../../src/server/upload-ui");
    const { uploadsCsv } = await import("../../src/server/uploads-csv");
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    const v = await uploadsOverview(fin);
    expect(v.uploads.length).toBeGreaterThan(1);
    const r = await uploadsCsv(fin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("uploaded_utc,file,type,entity,status,rows,accepted,warnings,rejected,duplicates,uploaded_by,confirmed_by,delete_after,content_sha256,upload_id");
    expect(r.rows).toBe(v.uploads.length);
    expect(lines.slice(1).map((l) => l.split(",").at(-1))).toEqual(v.uploads.map((u) => u.id));
    // no file contents: the rows of the stored files never appear
    expect(r.body).not.toContain("ORD-");
    const [rec] = (await ownerDb().execute(sql`select actor_user_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`)).rows as { actor_user_id: string; details: unknown }[];
    expect(rec.actor_user_id).toBe(fin.userId);
    expect(rec.details).toMatchObject({ format: "csv", scope: "uploads", counts: { rows: v.uploads.length }, sha256: r.sha256 });
    const us = await uploadsCsv({ ...fin, entityScope: ["ENT-LIVE-US"] });
    const usLines = us.body.trimEnd().split("\r\n").slice(1);
    expect(usLines.length).toBeGreaterThan(0);
    expect(usLines.every((l) => l.split(",")[3] === "ENT-LIVE-US")).toBe(true);
  });
  it("another merchant's export holds none of these uploads; a viewer is refused; the route needs a session", async () => {
    const { uploadsCsv } = await import("../../src/server/uploads-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/uploads/route");
    const a = (await uploadsCsv(await liveCtx(s, "finance@live-a.example", "a"))).body;
    const b = (await uploadsCsv(await liveCtx(s, "finance@live-b.example", "b"))).body;
    for (const id of a.trimEnd().split("\r\n").slice(1).map((l) => l.split(",").at(-1)!)) expect(b).not.toContain(id);
    await refused(uploadsCsv(await liveCtx(s, "viewer@live-a.example", "a")), "ACCESS_403");
    const res = await GET(new Request("http://127.0.0.1/api/control/merchant/exports/uploads"));
    expect([401, 403]).toContain(res.status);
  });
});

describe("Upload validation report Export CSV (B153)", () => {
  it("holds every report row in its order with the screen's words, no cell value, the filter applied, and is audited", async () => {
    const { uploadReportCsv } = await import("../../src/server/upload-report-csv");
    const { up } = await uploadAndValidate("ops@live-a.example", "provider_export", utf8(exportCsv([611, 612, 613], "RPT").replace("1.3500,", "abc,")), MAPPING);
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    const all = await validationReport(fin, up.upload.id, { pageSize: 500 });
    const r = await uploadReportCsv(fin, up.upload.id);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("row_in_file,status,reasons");
    expect(r.rows).toBe(all.total);
    expect(lines.slice(1).map((l) => Number(l.split(",")[0]))).toEqual(all.rows.map((x) => x.rowNumber));
    // row numbers count the header line, as the screen's "Row in file"
    expect(lines[1]).toBe("2,Rejected,Error: Quoted rate is not an amount.");
    expect(lines[2]).toBe("3,Accepted,");
    // never a value from the file
    expect(r.body).not.toContain("ORD-");
    expect(r.body).not.toContain("abc");
    const rejected = await uploadReportCsv(fin, up.upload.id, "rejected");
    expect(rejected.body.trimEnd().split("\r\n").slice(1).map((l) => l.split(",")[0])).toEqual(["2"]);
    const [rec] = (await ownerDb().execute(sql`select actor_user_id, entity_type, entity_id, details from audit_events where org_id = ${fin.orgId} and action = 'merchant_results_exported' order by seq desc limit 1`)).rows as { actor_user_id: string; entity_type: string; entity_id: string; details: unknown }[];
    expect(rec).toMatchObject({ actor_user_id: fin.userId, entity_type: "upload", entity_id: up.upload.id });
    expect(rec.details).toMatchObject({ format: "csv", scope: "upload_report", uploadId: up.upload.id, status: "rejected", counts: { rows: 1 }, sha256: rejected.sha256 });
  });
  it("another entity's member, another merchant and a viewer get nothing; the route needs a session", async () => {
    const { uploadReportCsv } = await import("../../src/server/upload-report-csv");
    const { GET } = await import("../../src/app/api/control/merchant/exports/uploads/[id]/report/route");
    const { up } = await uploadAndValidate("ops@live-a.example", "provider_export", utf8(exportCsv([621, 622], "RPT")), MAPPING);
    const fin = await liveCtx(s, "finance@live-a.example", "a");
    await expect(uploadReportCsv({ ...fin, entityScope: ["ENT-LIVE-US"] }, up.upload.id)).rejects.toThrow();
    await expect(uploadReportCsv(await liveCtx(s, "finance@live-b.example", "b"), up.upload.id)).rejects.toThrow();
    await refused(uploadReportCsv(await liveCtx(s, "viewer@live-a.example", "a"), up.upload.id), "ACCESS_403");
    const res = await GET(new Request(`http://127.0.0.1/api/control/merchant/exports/uploads/${up.upload.id}/report`), { params: Promise.resolve({ id: up.upload.id }) });
    expect([401, 403]).toContain(res.status);
  });
});
