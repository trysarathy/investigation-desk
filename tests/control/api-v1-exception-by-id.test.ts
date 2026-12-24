/**
 * v4 M5 (B179): GET /v1/exceptions/{id} with an API key, against PostgreSQL 16 and the real route handler. One exception
 * must read exactly as the list and the Exceptions screen show it; an id of another organisation, an unknown id and a
 * query parameter are refused; the Logs tab keeps the route's pattern, never the id. Fictional people and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { createApiKey } from "../../src/server/api-keys";
import { exceptionQueue } from "../../src/server/exception-queue";
import { runReconciliation } from "../../src/server/merchant";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, type TenantContext } from "../../src/server/tenant";
import type { ApiException } from "../../src/lib/clearline/api-v1/records";
import { OPENAPI_V1 } from "../../src/lib/clearline/api-v1/openapi";
import { GET as EXCEPTIONS } from "../../src/app/api/control/v1/exceptions/route";
import { GET as ONE } from "../../src/app/api/control/v1/exceptions/[id]/route";

const ADMIN = "admin@straits-demo.example", OPS = "ops@straits-demo.example";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>, admin: TenantContext, key: string, n = 0;
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const make = async (scopes: string[]) => (await createApiKey(admin, { name: `One key ${++n}`, scopes, days: 30 }, `apiv1one-${n}-${Date.now()}`)).body.key!;
const one = async (id: string, query = "", k = key) => {
  const r = await ONE(new Request(`http://127.0.0.1/api/control/v1/exceptions/${encodeURIComponent(id)}${query}`, { headers: { authorization: `Bearer ${k}` } }));
  return { status: r.status, body: (await r.json()) as ApiException & { error?: { code: string } } };
};

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  admin = await resolveTenant({ userId: seed.users[ADMIN], name: ADMIN, email: ADMIN }, MERCHANT_SEED_ORGS.sg.slug);
  const ops = await resolveTenant({ userId: seed.users[OPS], name: OPS, email: OPS }, MERCHANT_SEED_ORGS.sg.slug);
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, `apiv1one-${e}-${Date.now()}`);
  key = await make(["exceptions:read"]);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("GET /v1/exceptions/{id}", () => {
  it("returns each exception exactly as the list returns it, for every exception on the screen", async () => {
    const screen = (await exceptionQueue(admin)).exceptions;
    expect(screen.length).toBeGreaterThan(2);
    const list = await EXCEPTIONS(new Request("http://127.0.0.1/api/control/v1/exceptions?limit=200", { headers: { authorization: `Bearer ${key}` } }));
    const listed = ((await list.json()) as { data: ApiException[] }).data;
    expect(listed.map((e) => e.id)).toEqual(screen.map((e) => e.id));
    for (const e of listed) {
      const r = await one(e.id);
      expect(r.status, e.id).toBe(200);
      expect(r.body).toEqual(e);
    }
    expect(Object.keys((await one(listed[0].id)).body).sort()).toEqual([...OPENAPI_V1.components.schemas.Exception.required].sort());
    expect((await one("EX-BK-24823")).body).toMatchObject({ invoice_id: "BK-24823", status: "open", amount: { value: "-324.00", currency: "SGD" } });
  });

  it("an unknown id, another organisation's id and a query parameter are refused; the scope is required", async () => {
    expect(await one("EX-NOT-THERE")).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    // a fictional exception of another organisation, with an id this organisation does not have
    const [ae] = await rows(sql`select id from merchant_entities where org_id = ${seed.orgs.ae} order by id limit 1`);
    await ownerDb().execute(sql`insert into recon_exceptions (org_id, id, order_id, owner_role, reason, next_step, status, opened_at, entity_id)
      values (${seed.orgs.ae}, 'EX-OTHER-ORG-1', null, 'finance', 'Another organisation (fictional)', 'None', 'open', now(), ${String(ae.id)})`);
    expect((await rows(sql`select 1 from recon_exceptions where id = 'EX-OTHER-ORG-1'`)).length).toBe(1);
    expect(await one("EX-OTHER-ORG-1")).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
    expect(await one("EX-BK-24823", "?limit=1")).toMatchObject({ status: 400, body: { error: { code: "INVALID_PARAMETER" } } });
    expect(await one("EX-BK-24823", "", await make(["matches:read"]))).toMatchObject({ status: 403, body: { error: { code: "SCOPE_REQUIRED" } } });
    expect((await one("EX-BK-24823", "", "cl_live_not-a-key")).status).toBe(401);
  });

  it("the Logs tab keeps /v1/exceptions/{id}, never the id", async () => {
    const before = Number((await rows(sql`select count(*)::int as n from api_request_log where org_id = ${seed.orgs.sg} and path = '/v1/exceptions/{id}'`))[0].n);
    await one("EX-BK-24823");
    const after = await rows(sql`select path, status from api_request_log where org_id = ${seed.orgs.sg} and path = '/v1/exceptions/{id}' order by at desc`);
    expect(after.length).toBe(before + 1);
    expect((await rows(sql`select 1 from api_request_log where path like '%EX-%'`)).length).toBe(0);
  });
});
