/**
 * v4 M5 (B181): GET /v1/invoices/{id} with an API key, against PostgreSQL 16 and the real route handler. One invoice, by
 * the id GET /v1/invoices lists (and a payment.matched webhook carries), must read exactly as the list returns it; an id
 * of another organisation, an unknown id and a query parameter are refused; the Logs tab keeps the route's pattern,
 * never the id. Fictional people and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { createApiKey } from "../../src/server/api-keys";
import { runReconciliation } from "../../src/server/merchant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import type { ApiInvoice } from "../../src/lib/clearline/api-v1/records";
import { OPENAPI_V1 } from "../../src/lib/clearline/api-v1/openapi";
import { GET as INVOICES } from "../../src/app/api/control/v1/invoices/route";
import { GET as ONE } from "../../src/app/api/control/v1/invoices/[id]/route";

const ADMIN = "admin@straits-demo.example", OPS = "ops@straits-demo.example";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, admin: TenantContext, key: string, n = 0, listed: ApiInvoice[] = [];
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const make = async (scopes: string[]) => (await createApiKey(admin, { name: `Invoice key ${++n}`, scopes, days: 30 }, `apiv1inv1-${n}-${Date.now()}`)).body.key!;
const one = async (id: string, query = "", k = key) => {
  const r = await ONE(new Request(`http://127.0.0.1/api/control/v1/invoices/${encodeURIComponent(id)}${query}`, { headers: { authorization: `Bearer ${k}` } }));
  return { status: r.status, body: (await r.json()) as ApiInvoice & { error?: { code: string } } };
};

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  admin = await resolveTenant({ userId: seed.users[ADMIN], name: ADMIN, email: ADMIN }, MERCHANT_SEED_ORGS.sg.slug);
  const ops = await resolveTenant({ userId: seed.users[OPS], name: OPS, email: OPS }, MERCHANT_SEED_ORGS.sg.slug);
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `apiv1inv1-${e}-${Date.now()}`);
  key = await make(["invoices:read"]);
  const list = await INVOICES(new Request("http://127.0.0.1/api/control/v1/invoices?limit=200", { headers: { authorization: `Bearer ${key}` } }));
  listed = ((await list.json()) as { data: ApiInvoice[] }).data;
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("GET /v1/invoices/{id}", () => {
  it("returns each invoice exactly as the list returns it", async () => {
    expect(listed.length).toBeGreaterThan(2);
    expect(new Set(listed.map((i) => i.status)).size).toBeGreaterThan(1);
    for (const i of listed) {
      const r = await one(i.id);
      expect(r.status, i.id).toBe(200);
      expect(r.body).toEqual(i);
    }
    expect(Object.keys((await one(listed[0].id)).body).sort()).toEqual([...OPENAPI_V1.components.schemas.Invoice.required].sort());
  });

  it("an unknown id, another organisation's id and a query parameter are refused; the scope is required", async () => {
    expect(await one("INV-NOT-THERE")).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    // a fictional invoice of another organisation (copied from one of this organisation's rows), under an id this one lacks
    const [ae] = await rows(sql`select id from merchant_entities where org_id = ${seed.orgs.ae} order by id limit 1`);
    await ownerDb().execute(sql`insert into invoices select (jsonb_populate_record(null::invoices, to_jsonb(i)
      || jsonb_build_object('org_id', ${seed.orgs.ae}::text, 'order_id', 'INV-OTHER-ORG-2', 'entity_id', ${String(ae.id)}::text))).*
      from invoices i where org_id = ${seed.orgs.sg} and order_id = ${listed[0].id}`);
    expect((await rows(sql`select 1 from invoices where order_id = 'INV-OTHER-ORG-2'`)).length).toBe(1);
    expect(await one("INV-OTHER-ORG-2")).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    expect(await one(listed[0].id, "?limit=1")).toMatchObject({ status: 400, body: { error: { code: "INVALID_PARAMETER" } } });
    expect(await one(listed[0].id, "", await make(["matches:read"]))).toMatchObject({ status: 403, body: { error: { code: "SCOPE_REQUIRED" } } });
    expect((await one(listed[0].id, "", "cl_live_not-a-key")).status).toBe(401);
  });

  it("the Logs tab keeps /v1/invoices/{id}, never the id", async () => {
    const count = async () => Number((await rows(sql`select count(*)::int as n from api_request_log where org_id = ${seed.orgs.sg} and path = '/v1/invoices/{id}'`))[0].n);
    const before = await count();
    await one(listed[0].id);
    expect(await count()).toBe(before + 1);
    expect((await rows(sql`select 1 from api_request_log where path like ${"%" + listed[0].id + "%"}`)).length).toBe(0);
  });
});
