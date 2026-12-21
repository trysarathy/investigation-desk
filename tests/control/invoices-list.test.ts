/** v4 M3b: the Invoices list against PostgreSQL 16: status from the stored match, entity scope, tenant isolation, and reading changes nothing. Fictional data. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { runReconciliation } from "../../src/server/merchant";
import { invoicesList } from "../../src/server/invoices";
import { invoicesListCsv } from "../../src/server/exports";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";

let ops: TenantContext, finance: TenantContext, orgId: string;
beforeAll(async () => {
  await resetAndSeed();
  const seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  orgId = seed.orgs.sg;
  const as = (email: string) => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
  ops = await as("ops@straits-demo.example");
  finance = await as("finance@straits-demo.example");
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("invoicesList", () => {
  it("lists every invoice of the organisation, and no payment link before a reconciliation", async () => {
    const rows = await invoicesList(ops);
    const [n] = (await ownerDb().execute(sql`select count(*)::int n from invoices where org_id = ${orgId}`)).rows as { n: number }[];
    expect(rows).toHaveLength(n.n);
    expect(rows.every((r) => !r.hasPayment)).toBe(true);
  });

  it("follows the stored match after a reconciliation, and reading writes nothing", async () => {
    await runReconciliation(ops, "ENT-SG-01", "invoices-list-1");
    const count = async () => (await ownerDb().execute(sql`select (select count(*) from audit_events) a, (select count(*) from match_records) m`)).rows;
    const before = await count();
    const byId = new Map((await invoicesList(ops)).map((r) => [r.orderId, r]));
    expect(await count()).toEqual(before);
    expect(byId.get("BK-24823")).toMatchObject({ state: "exception", exceptionId: "EX-BK-24823", hasPayment: true });
    const recs = (await ownerDb().execute(sql`select order_id, decision from match_records where org_id = ${orgId} and decision in ('matched', 'matched_with_difference')`)).rows as { order_id: string; decision: string }[];
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) expect(byId.get(r.order_id), r.order_id).toMatchObject({ state: r.decision === "matched" ? "paid" : "paid_difference", openMinor: "0" });
  });

  it("keeps a scoped member to their entities", async () => {
    const rows = await invoicesList({ ...ops, entityScope: ["ENT-SG-02"] });
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.entityId))).toEqual(new Set(["ENT-SG-02"]));
  });

  it("exports the tab's rows, scoped the same way", async () => {
    const none = { entity: null, currency: null };
    const lines = (await invoicesListCsv(finance, "exception", none)).body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("invoice,entity,issued_at,status,amount,amount_unit,still_open,currency,network,exception_id");
    expect(lines.length - 1).toBe((await invoicesList(finance)).filter((r) => r.state === "exception").length);
    expect((await invoicesListCsv({ ...finance, entityScope: ["ENT-SG-02"] }, "all", none)).body).not.toContain("ENT-SG-01");
  });
});
