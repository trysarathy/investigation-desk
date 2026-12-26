/**
 * v4 M3b (B131, migration 0135): an orders file's optional "Customer" column, against PostgreSQL 16. The upload pipeline
 * stores it on the invoice (sealed at rest when field encryption is on, like ledger_invoices.contact); Invoices shows it
 * when the accounting system names no customer for the same invoice, and the accounting system's contact wins when it
 * does. A file without the column leaves it empty; the database refuses to change it once written. Fictional data.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { closeDatabase } from "../../src/server/db/client";
import type { TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { invoicesList } from "../../src/server/invoices";
import { reconciliationWorkbench } from "../../src/server/workbench";
import { exceptionQueue } from "../../src/server/exception-queue";
import { exceptionsListCsv } from "../../src/server/exports";
import { apiException } from "../../src/lib/clearline/api-v1/records";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed, fin: TenantContext, n = 0;
const key = () => `customer-key-${++n}-${Date.now()}`;
async function pipeline(c: TenantContext, fileName: string, bytes: Uint8Array, mapping: Mapping) {
  const up = await createUpload(c, { entityId: sc.SG.entityId, fileType: "orders_invoices", fileName, bytes }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(c, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(c, up.upload.id, key());
}
const dbError = (p: Promise<unknown>) => p.then(() => "no error", (e: { cause?: { message?: string }; message?: string }) => e.cause?.message ?? e.message ?? String(e));
const utf8 = (s: string) => new TextEncoder().encode(s);
const [named, without] = [sc.SG.orders.slice(0, 2), sc.SG.orders.slice(2, 3)];
const NAMES = ["Marrowfen (fictional)", "Tolvane, Pte (fictional)"];

beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb());
  fin = await liveCtx(s, "finance@live-a.example", "a");
  await pipeline(fin, "orders-customer.csv", utf8(["Invoice,Total,Currency,Issued,Customer", ...named.map((o, i) => `${o.orderId},${o.invoice},SGD,2026-11-01T00:00:00Z,"  ${NAMES[i]} "`)].join("\n") + "\n"),
    { fileType: "orders_invoices", columns: { ...sc.SG_ORDERS_MAPPING.columns, customer: { header: "Customer" } } });
  await pipeline(fin, "orders.csv", utf8(["Invoice,Total,Currency,Issued", ...without.map((o) => `${o.orderId},${o.invoice},SGD,2026-11-01T00:00:00Z`)].join("\n") + "\n"), sc.SG_ORDERS_MAPPING);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("the orders file's customer (B131)", () => {
  it("is stored on the invoice, trimmed, and a file without the column leaves it empty", async () => {
    const rows = (await ownerDb().execute(sql`select order_id, customer from invoices where org_id = ${s.orgs.a} order by order_id`)).rows as { order_id: string; customer: string | null }[];
    const by = Object.fromEntries(rows.map((r) => [r.order_id, r.customer]));
    expect(by[named[0].orderId]).toBe(NAMES[0]);
    expect(by[named[1].orderId]).toBe(NAMES[1]);
    expect(by[without[0].orderId]).toBeNull();
    // with field encryption on (CLEARLINE_TEST_ENCRYPTION=on) every customer also has its sealed copy, never the plaintext in it
    const sealed = (await ownerDb().execute(sql`select count(*)::int n from invoices where org_id = ${s.orgs.a} and customer is not null and (customer_enc is null or position(customer in customer_enc) > 0)`)).rows as { n: number }[];
    expect(sealed[0].n).toBe(process.env.CLEARLINE_KMS_KEYS ? 0 : 2);
  });

  it("shows in the Reconciliation workbench's open invoices too, opened from its sealed copy (B205)", async () => {
    const by = new Map((await reconciliationWorkbench(fin)).invoices.map((i) => [i.orderId, i.customer]));
    expect(by.get(named[0].orderId)).toBe(NAMES[0]);
    expect(by.get(named[1].orderId)).toBe(NAMES[1]);
    expect(by.get(without[0].orderId)).toBeNull();
  });

  it("can never be changed once written, nor a sealed copy added without its plaintext", async () => {
    expect(await dbError(ownerDb().execute(sql`update invoices set customer = 'Someone else (fictional)' where org_id = ${s.orgs.a} and order_id = ${named[0].orderId}`))).toMatch(/customer is written once/);
    expect(await dbError(ownerDb().execute(sql`update invoices set customer = 'Late (fictional)' where org_id = ${s.orgs.a} and order_id = ${without[0].orderId}`))).toMatch(/customer is written once/);
    expect(await dbError(ownerDb().execute(sql`update invoices set customer_enc = 'ce1.1.abc' where org_id = ${s.orgs.a} and order_id = ${without[0].orderId}`))).toMatch(/invoices_customer_chk/);
  });

  it("shows on Invoices, and the accounting system's contact for the same invoice wins", async () => {
    let byId = new Map((await invoicesList(fin)).map((r) => [r.orderId, r]));
    expect(byId.get(named[0].orderId)?.customer).toBe(NAMES[0]);
    expect(byId.get(without[0].orderId)?.customer).toBeNull();
    const [u] = (await ownerDb().execute(sql`select id from users where email = 'finance@live-a.example'`)).rows as { id: string }[];
    const up = "00000000-0000-4000-8000-00000000b131";
    await ownerDb().execute(sql`alter table ledger_invoices disable trigger user`);
    try {
      await ownerDb().execute(sql`insert into ledger_invoices (org_id, entity_id, invoice_number, order_ref, contact, currency, total_minor, status, issued_on, due_on, upload_id, source_row, uploaded_by)
        values (${s.orgs.a}, ${sc.SG.entityId}, 'XINV-B131', ${named[0].orderId}, 'Harbour Co (fictional)', 'SGD', 100, 'open', '2026-11-01', '2026-11-30', ${up}, 1, ${u.id})`);
    } finally { await ownerDb().execute(sql`alter table ledger_invoices enable trigger user`); }
    byId = new Map((await invoicesList(fin)).map((r) => [r.orderId, r]));
    expect(byId.get(named[0].orderId)?.customer).toBe("Harbour Co (fictional)");
    expect(byId.get(named[1].orderId)?.customer).toBe(NAMES[1]);
    await ownerDb().execute(sql`delete from ledger_invoices where upload_id = ${up}`);
  });

  it("names the invoice's customer on the Exceptions queue (B213, mockup 05), but not in its CSV or /v1", async () => {
    for (const [id, order] of [["EX-B213-1", named[0].orderId], ["EX-B213-2", without[0].orderId]])
      await ownerDb().execute(sql`insert into recon_exceptions (org_id, id, order_id, owner_role, reason, next_step, status, opened_at, entity_id)
        values (${s.orgs.a}, ${id}, ${order}, 'finance', 'Short of the invoice (fictional)', 'Ask the customer', 'open', now(), ${sc.SG.entityId})`);
    const by = new Map((await exceptionQueue(fin)).exceptions.map((e) => [e.id, e]));
    expect(by.get("EX-B213-1")?.customer).toBe(NAMES[0]);
    expect(by.get("EX-B213-2")?.customer).toBeNull(); // no source names one: nothing is guessed
    expect(JSON.stringify(apiException(by.get("EX-B213-1")!))).not.toContain("Marrowfen");
    expect((await exceptionsListCsv(fin, "all", { entity: null, type: null, owner: null, sla: null })).body).not.toContain("Marrowfen");
  });
});
