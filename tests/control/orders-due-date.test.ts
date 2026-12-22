/**
 * v4 M3b (B129, migration 0134): an orders file's optional "Due date" column, against PostgreSQL 16. The upload pipeline
 * stores it on the invoice; Invoices shows it when the accounting system has no due date for the same invoice, and the
 * accounting system's due date wins when it has one. A file without the column leaves it empty. Fictional data.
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
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed, fin: TenantContext, n = 0;
const key = () => `due-key-${++n}-${Date.now()}`;
async function pipeline(c: TenantContext, fileName: string, bytes: Uint8Array, mapping: Mapping) {
  const up = await createUpload(c, { entityId: sc.SG.entityId, fileType: "orders_invoices", fileName, bytes }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(c, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(c, up.upload.id, key());
}
const utf8 = (s: string) => new TextEncoder().encode(s);
const [withDue, without] = [sc.SG.orders.slice(0, 2), sc.SG.orders.slice(2, 3)];

beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb());
  fin = await liveCtx(s, "finance@live-a.example", "a");
  await pipeline(fin, "orders-due.csv", utf8(["Invoice,Total,Currency,Issued,Due date", ...withDue.map((o, i) => `${o.orderId},${o.invoice},SGD,2026-11-01T00:00:00Z,2026-11-${15 + i}`)].join("\n") + "\n"),
    { fileType: "orders_invoices", columns: { ...sc.SG_ORDERS_MAPPING.columns, due_on: { header: "Due date" } } });
  await pipeline(fin, "orders.csv", utf8(["Invoice,Total,Currency,Issued", ...without.map((o) => `${o.orderId},${o.invoice},SGD,2026-11-01T00:00:00Z`)].join("\n") + "\n"), sc.SG_ORDERS_MAPPING);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("the orders file's due date (B129)", () => {
  it("is stored on the invoice, and a file without the column leaves it empty", async () => {
    const rows = (await ownerDb().execute(sql`select order_id, due_on::text due from invoices where org_id = ${s.orgs.a} order by order_id`)).rows as { order_id: string; due: string | null }[];
    const due = Object.fromEntries(rows.map((r) => [r.order_id, r.due]));
    expect(due[withDue[0].orderId]).toBe("2026-11-15");
    expect(due[withDue[1].orderId]).toBe("2026-11-16");
    expect(due[without[0].orderId]).toBeNull();
  });

  it("shows on Invoices, and the accounting system's due date for the same invoice wins", async () => {
    let byId = new Map((await invoicesList(fin)).map((r) => [r.orderId, r]));
    expect(byId.get(withDue[0].orderId)?.dueOn).toBe("2026-11-15");
    expect(byId.get(without[0].orderId)?.dueOn).toBeNull();
    const [u] = (await ownerDb().execute(sql`select id from users where email = 'finance@live-a.example'`)).rows as { id: string }[];
    const up = "00000000-0000-4000-8000-00000000b129";
    await ownerDb().execute(sql`alter table ledger_invoices disable trigger user`);
    try {
      await ownerDb().execute(sql`insert into ledger_invoices (org_id, entity_id, invoice_number, order_ref, contact, currency, total_minor, status, issued_on, due_on, upload_id, source_row, uploaded_by)
        values (${s.orgs.a}, ${sc.SG.entityId}, 'XINV-B129', ${withDue[0].orderId}, 'Harbour Co (fictional)', 'SGD', 100, 'open', '2026-11-01', '2026-11-30', ${up}, 1, ${u.id})`);
    } finally { await ownerDb().execute(sql`alter table ledger_invoices enable trigger user`); }
    byId = new Map((await invoicesList(fin)).map((r) => [r.orderId, r]));
    expect(byId.get(withDue[0].orderId)).toMatchObject({ dueOn: "2026-11-30", customer: "Harbour Co (fictional)" });
    expect(byId.get(withDue[1].orderId)).toMatchObject({ dueOn: "2026-11-16", customer: null });
    await ownerDb().execute(sql`delete from ledger_invoices where upload_id = ${up}`);
  });
});
