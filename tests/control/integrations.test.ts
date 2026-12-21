/** v4 M3b: the Integrations read model against PostgreSQL 16: entity scope holds and reading writes nothing. Fictional data. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PASSWORD, closeOwner, ownerDb, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { integrationsView } from "../../src/server/integrations";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";

let finance: TenantContext;
beforeAll(async () => {
  await resetAndSeed();
  const seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  const email = "finance@straits-demo.example";
  finance = await resolveTenant({ userId: seed.users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("integrationsView", () => {
  it("lists the chains with stored transfers, both files and both ledgers, and writes nothing", async () => {
    const audits = async () => (await ownerDb().execute(sql`select count(*) from audit_events`)).rows;
    const before = await audits();
    const v = await integrationsView(finance);
    const nets = (await ownerDb().execute(sql`select distinct network from chain_transfers where org_id = ${finance.orgId} and source <> 'provider_export'`)).rows.map((r) => r.network);
    expect(nets.length).toBeGreaterThan(0);
    expect(v.sources.map((s) => s.key).sort()).toEqual([...nets, "provider", "bank"].sort());
    expect(v.ledgers.map((l) => l.provider)).toEqual(["xero", "qbo"]);
    expect(await audits()).toEqual(before);
  });
  it("a member with no matching entity sees no chain source, wallet or log row", async () => {
    const v = await integrationsView({ ...finance, entityScope: ["ENT-NONE"] });
    expect(v.sources.map((s) => s.key)).toEqual(["provider", "bank"]);
    expect(v.sources.every((s) => s.lastBlock === "–")).toBe(true);
    expect(v.log).toEqual([]);
  });
  it("refuses a role that may not read", async () => {
    await expect(integrationsView({ ...finance, role: "auditor" })).rejects.toMatchObject({ status: 403 });
  });
});
