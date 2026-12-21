/** v4 M3b: the Reports CSVs against PostgreSQL 16: totals tie to the Invoices list, entity scope holds, each export is audited. Fictional data. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { runReconciliation } from "../../src/server/merchant";
import { invoicesList } from "../../src/server/invoices";
import { reportCsv } from "../../src/server/exports";
import { inInvoiceTab } from "../../src/lib/clearline/merchant/invoices-view";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";

let finance: TenantContext;
beforeAll(async () => {
  await resetAndSeed();
  const seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const as = (email: string) => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
  const ops = await as("ops@straits-demo.example");
  finance = await as("finance@straits-demo.example");
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `reports-${e}`);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });
const lines = (body: string) => body.trimEnd().split("\r\n").map((l) => l.split(","));

describe("reportCsv", () => {
  it("the reconciliation report counts every invoice of the month once and is audited", async () => {
    const audits = async () => Number((await ownerDb().execute(sql`select count(*) as n from audit_events where action = 'merchant_results_exported'`)).rows[0].n);
    const before = await audits();
    const [head, ...rows] = lines((await reportCsv(finance, { report: "reconciliation", entity: "ENT-SG-01", month: "2026-11" })).body);
    expect(await audits()).toBe(before + 1);
    expect(head.slice(3, 8)).toEqual(["result", "invoices", "invoiced", "settled", "still_open"]);
    const totals = rows.filter((r) => r[3] === "Total"), parts = rows.filter((r) => r[3] !== "Total");
    const issued = (await invoicesList(finance)).filter((i) => i.entityId === "ENT-SG-01" && new Date(Date.parse(i.issuedAt) + 480 * 60_000).toISOString().startsWith("2026-11"));
    expect(issued.length).toBeGreaterThan(0);
    for (const rs of [totals, parts]) expect(rs.reduce((a, r) => a + Number(r[4]), 0)).toBe(issued.length);
  });
  it("aging lists exactly the open invoices, and a scoped member sees only their entities", async () => {
    const open = (await invoicesList(finance)).filter((i) => !inInvoiceTab("paid", i.state) && i.state !== "void");
    expect(open.length).toBeGreaterThan(0);
    expect(lines((await reportCsv(finance, { report: "aging", entity: null })).body)).toHaveLength(open.length + 1);
    const scoped = { ...finance, entityScope: ["ENT-SG-02"] };
    expect((await reportCsv(scoped, { report: "aging", entity: null })).body).not.toContain("ENT-SG-01");
    await expect(reportCsv(scoped, { report: "aging", entity: "ENT-SG-01" })).rejects.toMatchObject({ status: 404 });
    await expect(reportCsv(scoped, { report: "reconciliation", entity: "ENT-SG-01", month: "2026-11" })).rejects.toMatchObject({ status: 404 });
  });
});
