/**
 * v4 M5 Developers "Logs" tab (drizzle/0133, B121), against PostgreSQL 16 and the real route handlers.
 * Fictional people and data only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { closeOwner, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase, database } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { API_LOG_LIMIT, apiLogCsv, apiRequestTotals, createApiKey, listApiRequests } from "../../src/server/api-keys";
import { GET as exportLogs } from "../../src/app/api/control/merchant/exports/api-requests/route";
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

  it("Export CSV (B141) holds every request this organisation's keys made, newest first, with the masked key only; it is audited", async () => {
    const k = await make(["transfers:read"]);
    for (let i = 0; i < 3; i++) expect((await transfers(req("transfers?limit=2", k.key))).status).toBe(200);
    const shown = await listApiRequests(admin);
    const r = await apiLogCsv(admin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("time_utc,key_name,key,method,path,status,result,duration_ms");
    const all = (await rows(sql`select count(*)::int as c from api_request_log where org_id = ${admin.orgId}::uuid`))[0].c;
    expect(r.rows).toBe(all);
    expect(lines.length - 1).toBe(all);
    // the same rows as the screen, in the same order
    expect(lines.slice(1, 1 + shown.length).map((l) => l.split(",").slice(0, 6))).toEqual(shown.map((x) => [x.at, x.keyName, x.key, x.method, x.path, String(x.status)]));
    expect(r.body).toContain(`${k.prefix}…${k.last4}`);
    expect(r.body).not.toContain(k.key);
    expect(r.body).not.toContain("limit=");
    expect(r.sha256).toBe(createHash("sha256").update(r.body).digest("hex"));
    const [rec] = await ownerDb().select().from(t.auditEvents).where(and(eq(t.auditEvents.orgId, admin.orgId), eq(t.auditEvents.action, "api_log_exported"))).orderBy(desc(t.auditEvents.seq)).limit(1);
    expect(rec.actorUserId).toBe(admin.userId);
    expect(rec.details).toMatchObject({ format: "csv", counts: { rows: all }, sha256: r.sha256 });
  });

  it("Export CSV is refused to another member and holds nothing of another organisation; the route needs a session", async () => {
    await expect(apiLogCsv(finance)).rejects.toBeInstanceOf(AccessDenied);
    // a request made with another organisation's key (written as the owner) never appears in this organisation's file
    const [mine] = await rows(sql`select key_id from api_request_log where org_id = ${admin.orgId}::uuid limit 1`);
    const otherOrg = (await rows(sql`select id from organizations where slug = ${MERCHANT_SEED_ORGS.ae.slug}`))[0].id;
    const [other] = await rows(sql`insert into api_keys (org_id, name, prefix, last4, key_sha256, scopes, valid_days, created_by, expires_at)
      select ${otherOrg}::uuid, 'Other org key', prefix, 'ffff', md5(random()::text) || md5(random()::text), scopes, valid_days, created_by, expires_at from api_keys where id = ${mine.key_id}::uuid returning id`);
    await rows(sql`insert into api_request_log (org_id, key_id, method, path, status, duration_ms) values (${otherOrg}::uuid, ${other.id}::uuid, 'GET', '/v1/wallets', 200, 7)`);
    const r = await apiLogCsv(admin);
    expect(r.body).not.toContain("Other org key");
    expect(r.body).not.toContain("/v1/wallets");
    const res = await exportLogs(new Request("http://127.0.0.1/api/control/merchant/exports/api-requests"));
    expect([401, 403]).toContain(res.status);
    expect(await res.text()).not.toContain("/v1/");
  });

  it("B381: the Logs tab counts every kept request and every refusal, not only the newest it lists", async () => {
    const k = await make(["transfers:read"]);
    // written as the owner: API_LOG_LIMIT + 5 requests, 7 of them refused (outside 2xx), the refused ones the oldest
    await rows(sql`insert into api_request_log (org_id, key_id, at, method, path, status, duration_ms)
      select ${admin.orgId}::uuid, ${k.id}::uuid, now() - (g || ' seconds')::interval, 'GET', '/v1/transfers',
        case when g > ${API_LOG_LIMIT - 2} then 401 else 200 end, 3
      from generate_series(1, ${API_LOG_LIMIT + 5}) g`);
    const all = (await rows(sql`select count(*)::int as c, (count(*) filter (where status not between 200 and 299))::int as r from api_request_log where org_id = ${admin.orgId}::uuid`))[0];
    const shown = await listApiRequests(admin);
    expect(shown).toHaveLength(API_LOG_LIMIT);
    expect(await apiRequestTotals(admin)).toEqual({ total: all.c, refused: all.r });
    expect(all.c).toBeGreaterThan(API_LOG_LIMIT);
    // the oldest refusals are past the list: counting only the list (the old header) undercounts them
    expect(shown.filter((r) => r.status < 200 || r.status > 299).length).toBeLessThan(all.r as number);
    await expect(apiRequestTotals(finance)).rejects.toBeInstanceOf(AccessDenied);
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
