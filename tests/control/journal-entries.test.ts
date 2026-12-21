/** v4 M3b: the Journal read model against PostgreSQL 16: every stored entry balances, replaced ones are left out, entity scope holds, reading writes nothing. Fictional data. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { runReconciliation } from "../../src/server/merchant";
import { journalEntries } from "../../src/server/journal";
import { journalLinesCsv } from "../../src/server/exports";
import { journalTotals } from "../../src/lib/clearline/merchant/journal-view";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";

let finance: TenantContext;
beforeAll(async () => {
  await resetAndSeed();
  const seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const as = (email: string) => resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
  const ops = await as("ops@straits-demo.example");
  finance = await as("finance@straits-demo.example");
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `journal-${e}`);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("journalEntries", () => {
  it("every stored entry balances, and reading writes nothing", async () => {
    const audits = async () => (await ownerDb().execute(sql`select count(*) from audit_events`)).rows;
    const before = await audits();
    const es = await journalEntries(finance);
    expect(es.length).toBeGreaterThan(0);
    expect(journalTotals(es).unbalanced).toEqual([]);
    expect(await audits()).toEqual(before);
    expect(es.find((e) => e.id === "JP-CONF-PP-24817")?.lines.map((l) => [l.side, l.amountMinor])).toEqual([["debit", "134865"], ["debit", "135"], ["credit", "135000"]]);
  });
  it("keeps a scoped member to their entities, in the CSV too", async () => {
    const scoped = { ...finance, entityScope: ["ENT-SG-02"] };
    expect(new Set((await journalEntries(scoped)).map((e) => e.entityId))).toEqual(new Set(["ENT-SG-02"]));
    expect((await journalLinesCsv(scoped, "all", { entity: null, month: null })).body).not.toContain("ENT-SG-01");
  });
  it("leaves out an entry a later run replaced", async () => {
    const [first] = await journalEntries(finance);
    await ownerDb().execute(sql`update merchant_journal_proposals set status = 'superseded' where org_id = ${finance.orgId} and id = ${first.id}`);
    expect((await journalEntries(finance)).map((e) => e.id)).not.toContain(first.id);
  });
});
