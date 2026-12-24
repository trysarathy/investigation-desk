/**
 * v4 M5 (B182): GET /v1/wallets/{id} with an API key, against PostgreSQL 16 and the real route handler. One listed
 * wallet, by the id GET /v1/wallets returns, must read exactly as the list returns it (a removed one too); an id of
 * another organisation, an unknown id and a query parameter are refused; the Logs tab keeps the route's pattern, never
 * the id. Fictional people, wallets and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { createApiKey } from "../../src/server/api-keys";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import type { ApiWallet } from "../../src/lib/clearline/api-v1/records";
import { OPENAPI_V1 } from "../../src/lib/clearline/api-v1/openapi";
import { GET as WALLETS } from "../../src/app/api/control/v1/wallets/route";
import { GET as ONE } from "../../src/app/api/control/v1/wallets/[id]/route";

const ADMIN = "admin@straits-demo.example";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, admin: TenantContext, key: string, n = 0, listed: ApiWallet[] = [], otherId = "";
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const make = async (scopes: string[]) => (await createApiKey(admin, { name: `Wallet key ${++n}`, scopes, days: 30 }, `apiv1w1-${n}-${Date.now()}`)).body.key!;
const one = async (id: string, query = "", k = key) => {
  const r = await ONE(new Request(`http://127.0.0.1/api/control/v1/wallets/${encodeURIComponent(id)}${query}`, { headers: { authorization: `Bearer ${k}` } }));
  return { status: r.status, body: (await r.json()) as ApiWallet & { error?: { code: string } } };
};

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  admin = await resolveTenant({ userId: seed.users[ADMIN], name: ADMIN, email: ADMIN }, MERCHANT_SEED_ORGS.sg.slug);
  // fictional listed wallets: two entities, one taken off the list, and one in another organisation
  const add = (org: string, entity: string, network: string, address: string, label: string, status = "active") => ownerDb().execute(sql`insert into entity_wallets
    (org_id, entity_id, network, address, label, status, removed_at) values (${org}, ${entity}, ${network}, ${address}, ${label}, ${status}, ${status === "removed" ? new Date() : null})`);
  await add(seed.orgs.sg, "ENT-SG-01", "base", "0x00000000000000000000000000000000000b0a61", "Treasury – Base (fictional)");
  await add(seed.orgs.sg, "ENT-SG-02", "base", "0x00000000000000000000000000000000000b0a62", "Old receipts (fictional)", "removed");
  const [ae] = await rows(sql`select id from merchant_entities where org_id = ${seed.orgs.ae} order by id limit 1`);
  await add(seed.orgs.ae, String(ae.id), "base", "0x00000000000000000000000000000000000b0a63", "Another organisation (fictional)");
  const [other] = await rows(sql`select id from entity_wallets where org_id = ${seed.orgs.ae} and address = '0x00000000000000000000000000000000000b0a63'`);
  otherId = String(other.id);
  key = await make(["wallets:read"]);
  const list = await WALLETS(new Request("http://127.0.0.1/api/control/v1/wallets?limit=200", { headers: { authorization: `Bearer ${key}` } }));
  listed = ((await list.json()) as { data: ApiWallet[] }).data;
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("GET /v1/wallets/{id}", () => {
  it("returns each listed wallet, a removed one too, exactly as the list returns it", async () => {
    expect(listed.length).toBeGreaterThanOrEqual(2);
    expect(listed.map((w) => w.status)).toContain("removed");
    for (const w of listed) {
      const r = await one(w.id);
      expect(r.status, w.id).toBe(200);
      expect(r.body).toEqual(w);
    }
    expect(Object.keys((await one(listed[0].id)).body).sort()).toEqual([...OPENAPI_V1.components.schemas.Wallet.required].sort());
  });

  it("an unknown id, another organisation's id and a query parameter are refused; the scope is required", async () => {
    expect(otherId).not.toBe("");
    expect(listed.map((w) => w.id)).not.toContain(otherId);
    expect(await one(otherId)).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    expect(await one("00000000-0000-4000-8000-000000000000")).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    expect(await one(listed[0].id, "?network=base")).toMatchObject({ status: 400, body: { error: { code: "INVALID_PARAMETER" } } });
    expect(await one(listed[0].id, "", await make(["invoices:read"]))).toMatchObject({ status: 403, body: { error: { code: "SCOPE_REQUIRED" } } });
    expect((await one(listed[0].id, "", "cl_live_not-a-key")).status).toBe(401);
  });

  it("the Logs tab keeps /v1/wallets/{id}, never the id", async () => {
    const count = async () => Number((await rows(sql`select count(*)::int as n from api_request_log where org_id = ${seed.orgs.sg} and path = '/v1/wallets/{id}'`))[0].n);
    const before = await count();
    await one(listed[0].id);
    expect(await count()).toBe(before + 1);
    expect((await rows(sql`select 1 from api_request_log where path like ${"%" + listed[0].id + "%"}`)).length).toBe(0);
  });
});
