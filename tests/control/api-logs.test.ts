/**
 * v4 M5 Developers "Logs" tab (drizzle/0133, B121), against PostgreSQL 16 and the real route handlers.
 * Fictional people and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase, database } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { createApiKey, listApiRequests } from "../../src/server/api-keys";
import { MERCHANT_SEED_ORGS, seedMerchantCases } from "../../src/server/merchant-seed";
import { AccessDenied, resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import { GET as transfers } from "../../src/app/api/control/v1/transfers/route";
import { GET as matches } from "../../src/app/api/control/v1/matches/route";

let seed: Awaited<ReturnType<typeof seedMerchantCases>>, admin: TenantContext, finance: TenantContext;
let n = 0;
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const ctxOf = (email: string, org: string) => resolveTenant({ userId: seed.users[email], name: email, email }, org);
const make = async (scopes: string[]) => { const b = (await createApiKey(admin, { name: `Log key ${++n}`, scopes, days: 30 }, `apilog-${n}-${Date.now()}`)).body; return { id: b.id, key: b.key!, prefix: b.prefix, last4: b.last4 }; };
const req = (path: string, key: string | null) => new Request(`http://127.0.0.1/api/control/v1/${path}`, { headers: key ? { authorization: `Bearer ${key}` } : {} });

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  admin = await ctxOf("admin@straits-demo.example", MERCHANT_SEED_ORGS.sg.slug);
  finance = await ctxOf("finance@straits-demo.example", MERCHANT_SEED_ORGS.sg.slug);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("API request log", () => {
  it("records each request made with a working key: path without query, status in plain words, newest first", async () => {
    const k = await make(["transfers:read"]);
    expect((await transfers(req("transfers?limit=3&network=base", k.key))).status).toBe(200);
    expect((await matches(req("matches", k.key))).status).toBe(403); // no matches:read scope
    expect((await transfers(req("transfers?limit=999", k.key))).status).toBe(400);
    const log = await listApiRequests(admin);
    expect(log.map((r) => [r.method, r.path, r.status])).toEqual([["GET", "/v1/transfers", 400], ["GET", "/v1/matches", 403], ["GET", "/v1/transfers", 200]]);
    expect(log[0]).toMatchObject({ keyName: k.id ? `Log key ${n}` : "", key: `${k.prefix}…${k.last4}` });
    expect(log.every((r) => r.durationMs >= 0)).toBe(true);
    // the key itself and the query string are stored nowhere in the table
    const raw = JSON.stringify(await rows(sql`select * from api_request_log`));
    expect(raw).not.toContain(k.key);
    expect(raw).not.toContain("limit=");
  });

  it("a request with no working key is not recorded (it belongs to no organisation)", async () => {
    const before = (await rows(sql`select count(*)::int as c from api_request_log`))[0].c;
    expect((await transfers(req("transfers", null))).status).toBe(401);
    expect((await transfers(req("transfers", `cl_test_${"0".repeat(48)}`))).status).toBe(401);
    expect((await rows(sql`select count(*)::int as c from api_request_log`))[0].c).toBe(before);
  });

  it("only an Admin with every entity reads it; another member and another organisation see nothing", async () => {
    await expect(listApiRequests(finance)).rejects.toBeInstanceOf(AccessDenied);
    // row-level security, not only the server check: the finance member's own read returns no row
    const seen = await withTenant({ userId: finance.userId, orgId: finance.orgId }, (tx) => tx.select().from(t.apiRequestLog), { read: true });
    expect(seen).toEqual([]);
    const ae = await ctxOf("finance@dunehaven-demo.example", MERCHANT_SEED_ORGS.ae.slug);
    expect(await withTenant({ userId: ae.userId, orgId: ae.orgId }, (tx) => tx.select().from(t.apiRequestLog), { read: true })).toEqual([]);
  });

  it("the app login cannot write the table directly, and the log keeps 30 days", async () => {
    const [row] = await rows(sql`select org_id, key_id from api_request_log limit 1`);
    await expect(database().execute(sql`insert into api_request_log (org_id, key_id, method, path, status, duration_ms) values (${row.org_id}::uuid, ${row.key_id}::uuid, 'GET', '/v1/transfers', 200, 1)`)).rejects.toThrow();
    await expect(database().execute(sql`delete from api_request_log`)).rejects.toThrow();
    await rows(sql`insert into api_request_log (org_id, key_id, at, method, path, status, duration_ms) values (${row.org_id}::uuid, ${row.key_id}::uuid, now() - interval '31 days', 'GET', '/v1/transfers', 200, 1)`);
    const old = async () => (await rows(sql`select count(*)::int as c from api_request_log where at < now() - interval '30 days'`))[0].c;
    expect(await old()).toBe(1);
    expect((await database().execute(sql`select app_log_api_request(${row.key_id}::uuid, 'GET', '/v1/exceptions', 200, 5) as ok`)).rows[0]).toEqual({ ok: true });
    expect(await old()).toBe(0);
    // an unknown key writes nothing; a path outside /v1 is refused by the table
    expect((await database().execute(sql`select app_log_api_request(gen_random_uuid(), 'GET', '/v1/transfers', 200, 5) as ok`)).rows[0]).toEqual({ ok: false });
    await expect(database().execute(sql`select app_log_api_request(${row.key_id}::uuid, 'GET', '/v1/transfers?limit=1', 200, 5)`)).rejects.toThrow();
  });
});
