/**
 * v4 M5 part 4 (drizzle/0119): signed webhooks against PostgreSQL 16. The secret is shown once and stored sealed; only an
 * unscoped Admin manages endpoints (server AND database); a run queues its events in its own transaction; the worker signs,
 * retries, stops, and logs every try. Nothing here opens a socket. Fictional people and data only.
 */
process.env.CLEARLINE_KMS_KEYS ??= `ctest:${Buffer.from("fictional-test-master-key-000001").toString("base64")}`;
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { closeJobs, closeOwner, jobsDb, ownerDb, PASSWORD, resetAndSeed } from "./harness";
import { closeDatabase } from "../../src/server/db/client";
import { RETRY_AFTER_SECONDS } from "../../src/lib/clearline/api-v1/webhooks";
import { SafeHttpError, type safePost } from "../../src/lib/clearline/provider-api/safe-http";
import { verifyWebhook } from "../../src/lib/clearline/provider-api/webhook";
import { keyStatus } from "../../src/server/crypto/maintenance";
import { runReconciliation } from "../../src/server/merchant";
import { MERCHANT_SEED_ORGS, MERCHANT_SEED_USERS, seedMerchantCases } from "../../src/server/merchant-seed";
import { resolveTenant, withTenant, type TenantContext } from "../../src/server/tenant";
import * as t from "../../src/server/db/schema";
import { createWebhook, queueWebhooks, removeWebhook, sendDueWebhooks, webhooksView, webhookTriesCsv } from "../../src/server/webhooks";
import { GET as exportTries } from "../../src/app/api/control/merchant/exports/webhook-deliveries/route";
import { GET as exportEndpoints } from "../../src/app/api/control/merchant/exports/webhook-endpoints/route";
import { GET as exportKeys } from "../../src/app/api/control/merchant/exports/api-keys/route";
import { apiKeysCsv, webhookEndpointsCsv } from "../../src/server/developer-exports";
import { createApiKey } from "../../src/server/api-keys";

const ADMIN = "admin@straits-demo.example", FINANCE = "finance@straits-demo.example";
let seed: Awaited<ReturnType<typeof seedMerchantCases>>;
let admin: TenantContext, finance: TenantContext, ops: TenantContext;
const users: Record<string, string> = {};
let n = 0;
const key = () => `hook-test-${++n}-${Date.now()}`;
const ctx = (email: string) => resolveTenant({ userId: users[email], name: email, email }, MERCHANT_SEED_ORGS.sg.slug);
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];
const as = (email: string, q: ReturnType<typeof sql>, org = seed.orgs.sg) => withTenant({ userId: users[email], orgId: org }, (tx) => tx.execute(q));
async function dbRefuses(p: Promise<unknown>, re: RegExp) {
  try { await p; } catch (e) { const err = e as Error & { cause?: Error }; expect(`${err.message} ${err.cause?.message ?? ""}`).toMatch(re); return; }
  throw new Error(`expected the database to refuse ${re}`);
}
const event = (record: string) => withTenant({ userId: finance.userId, orgId: finance.orgId }, (tx) => queueWebhooks(tx, () => [{ type: "payment.matched", record, entity: null, status: "matched" }]));
/** A receiver that answers as told and keeps what it got. */
function receiver(answer: (i: number) => number | SafeHttpError) {
  const got: { url: string; signature: string; body: string }[] = [];
  const post: typeof safePost = async (r) => { got.push({ url: r.url, signature: r.headers!["Clearline-Signature"], body: r.body }); const a = answer(got.length); if (typeof a !== "number") throw a; return { status: a }; };
  return { got, post };
}

beforeAll(async () => {
  await resetAndSeed();
  seed = await seedMerchantCases(ownerDb(), { password: PASSWORD });
  for (const u of MERCHANT_SEED_USERS) users[u.email] = seed.users[u.email];
  admin = await ctx(ADMIN); finance = await ctx(FINANCE); ops = await ctx("ops@straits-demo.example");
});
afterAll(async () => { await closeDatabase(); await closeJobs(); await closeOwner(); });

describe("signed webhooks", () => {
  let endpoint: string, secret: string, events = 0;

  it("nothing is queued while nobody listens, and the caller is not even asked for its events", async () => {
    const asked = await withTenant({ userId: finance.userId, orgId: finance.orgId }, (tx) => queueWebhooks(tx, () => { throw new Error("asked"); }));
    expect(asked).toBe(0);
  });

  it("the secret is shown once: stored sealed, and in no repeat, audit row or saved answer", async () => {
    const idem = key(), input = { url: "https://ops.example.com/hooks/clearline", events: ["payment.matched", "exception.created"] };
    const made = await createWebhook(admin, input, idem);
    secret = made.body.secret!; endpoint = made.body.id;
    expect(secret).toMatch(/^whsec_[0-9a-f]{48}$/);
    expect(await createWebhook(admin, input, idem)).toMatchObject({ replayed: true, body: { id: endpoint, secret: null } });
    for (const table of ["webhook_endpoints", "idempotency_records", "audit_events"]) {
      expect((await rows(sql`select count(*)::int as n from ${sql.identifier(table)} x where row_to_json(x)::text like ${`%${secret.slice(6)}%`}`))[0].n, table).toBe(0);
    }
    expect((await rows(sql`select secret_enc from webhook_endpoints`))[0].secret_enc).toMatch(/^ce1\.1\./);
    // the key that sealed it counts as in use, so key clean-up never throws it away
    expect((await keyStatus(ownerDb(), { orgIds: [seed.orgs.sg] }))[0].sealedByVersion["1"]).toBeGreaterThan(0);
    await expect(createWebhook(admin, input, key())).rejects.toMatchObject({ status: 409 });
    for (const url of ["http://ops.example.com", "https://169.254.169.254/latest", "https://localhost/x"]) await expect((async () => createWebhook(admin, { ...input, url }, key()))()).rejects.toThrow();
  });

  it("only an unscoped Admin manages or reads them: the server and the database both refuse everyone else", async () => {
    await expect(createWebhook(finance, { url: "https://a.example.com/x", events: ["payment.matched"] }, key())).rejects.toMatchObject({ status: 403 });
    await expect(webhooksView({ ...admin, entityScope: ["ENT-SG-01"] })).rejects.toMatchObject({ status: 403 });
    await dbRefuses(as(FINANCE, sql`select app_add_webhook_endpoint(gen_random_uuid(), 'https://a.example.com/x', array['payment.matched'], ${"x".repeat(50)})`), /only an Admin/);
    await dbRefuses(as(FINANCE, sql`select app_take_webhooks(now(), 5)`), /only an Admin/);
    expect((await as(FINANCE, sql`select id from webhook_endpoints`)).rows).toEqual([]);
    await dbRefuses(as(ADMIN, sql`update webhook_endpoints set url = 'https://b.example.com/x'`), /permission denied/);
    await dbRefuses(as(ADMIN, sql`select * from webhooks_due(now(), 5)`), /permission denied/);
    await dbRefuses(as(ADMIN, sql`select app_remove_webhook_endpoint(${endpoint}::uuid)`, seed.orgs.ae), /only an Admin/);
    await dbRefuses(ownerDb().execute(sql`update webhook_endpoints set url = 'https://b.example.com/x'`), /never changes/);
    await dbRefuses(jobsDb().execute(sql`select * from webhook_endpoints`), /permission denied/);
  });

  it("a run announces a payment it newly matched and an exception it newly found, once, with ids only", async () => {
    const run = async (version?: string) => { for (const e of ["ENT-SG-01", "ENT-SG-02"]) await runReconciliation(ops, e, key(), version ? { ruleSetVersion: version } : {}); };
    const queued = () => rows(sql`select event_type as type, record_id as id, record_status as status, entity_id as entity from webhook_deliveries order by 1, 2`);
    await run();
    const want = await rows(sql`select * from (select 'exception.created' as type, id, 'open' as status, entity_id as entity from recon_exceptions where org_id = ${seed.orgs.sg}
      union all select 'payment.matched', m.order_id, m.decision, i.entity_id from match_records m join invoices i on i.org_id = m.org_id and i.order_id = m.order_id
        where m.org_id = ${seed.orgs.sg} and m.decision in ('matched', 'matched_with_difference')) x order by 1, 2`);
    expect(new Set(want.map((w) => w.type)).size).toBe(2);
    expect(await queued()).toEqual(want);
    events = want.length;
    await run("hook-test-2"); // the same decisions under another rule set: nothing new to say
    expect(await queued()).toEqual(want);
    // a payment that stops matching and later matches again is announced again
    const again = want.find((w) => w.type === "payment.matched")!;
    await ownerDb().execute(sql`update match_records set decision = 'exception' where org_id = ${seed.orgs.sg} and order_id = ${again.id}`);
    await run("hook-test-3");
    events += 1;
    expect(await queued()).toHaveLength(events);
  });

  it("a rolled-back run queues nothing", async () => {
    await expect(withTenant({ userId: finance.userId, orgId: finance.orgId }, async (tx) => { await queueWebhooks(tx, () => [{ type: "payment.matched", record: "X", entity: null, status: "matched" }]); throw new Error("run failed"); })).rejects.toThrow("run failed");
    expect(await rows(sql`select 1 from webhook_deliveries where record_id = 'X'`)).toHaveLength(0);
  });

  it("the worker sends it signed, and the receiver can check it with the secret", async () => {
    const at = Date.now() + 1_000, { got, post } = receiver(() => 200);
    expect(await sendDueWebhooks(jobsDb(), { clock: () => at, post })).toMatchObject({ sent: events, failed: 0, organisations: 1 });
    expect(got[0].url).toBe("https://ops.example.com/hooks/clearline");
    expect(verifyWebhook({ secret, body: new TextEncoder().encode(got[0].body), signature: got[0].signature, nowSeconds: Math.floor(at / 1000) })).toMatchObject({ ok: true });
    expect(Object.keys(JSON.parse(got[0].body).data)).toEqual(["id", "entity_id", "status", "url"]);
    expect((await webhooksView(admin)).endpoints[0]).toMatchObject({ tries24h: events, ok24h: events });
    expect(await sendDueWebhooks(jobsDb(), { clock: () => at + 1, post })).toMatchObject({ sent: 0, organisations: 0 });
  });

  it("a failing receiver is tried seven times with growing waits, every try is logged, then it stops", async () => {
    await event("BK-RETRY");
    let at = Date.now() + 2_000;
    const { got, post } = receiver((i) => (i === 2 ? new SafeHttpError("timeout") : 503));
    for (const wait of [...RETRY_AFTER_SECONDS, null]) {
      expect(await sendDueWebhooks(jobsDb(), { clock: () => at, post })).toMatchObject({ sent: 0, failed: 1 });
      expect(await sendDueWebhooks(jobsDb(), { clock: () => at + 59_000, post }), "not before its time").toMatchObject({ failed: 0 });
      at += (wait ?? 0) * 1000;
    }
    expect(new Set(got.map((g) => JSON.parse(g.body).id)).size, "the same event id on every try").toBe(1);
    expect(new Set(got.map((g) => g.signature)).size, "signed again on every try").toBe(7);
    const log = await rows(sql`select a.attempt, a.http_status, a.error from webhook_attempts a join webhook_deliveries d on d.id = a.delivery_id where d.record_id = 'BK-RETRY' order by 1`);
    expect(log.map((l) => l.http_status ?? l.error)).toEqual([503, "timeout", 503, 503, 503, 503, 503]);
    expect((await rows(sql`select state from webhook_deliveries where record_id = 'BK-RETRY'`))[0].state).toBe("failed");
    await dbRefuses(ownerDb().execute(sql`update webhook_attempts set http_status = 200, error = null`), /./);
    await dbRefuses(ownerDb().execute(sql`delete from webhook_attempts`), /./);
  });

  it("two senders never take the same event, and a sender that dies does not lose it", async () => {
    await event("BK-LEASE");
    const now = new Date(Date.now() + 3_000), take = (d: Date) => as(ADMIN, sql`select record_id from app_take_webhooks(${d}, 10)`).then((r) => r.rows.length);
    const both = await Promise.all([take(now), take(now)]);
    expect(both[0] + both[1]).toBe(1);
    expect(await take(new Date(now.getTime() + 119_000))).toBe(0);
    expect(await take(new Date(now.getTime() + 121_000))).toBe(1);
  });

  it("removing an endpoint stops what was waiting for it", async () => {
    expect((await removeWebhook(admin, { endpointId: endpoint }, key())).status).toBe(200);
    expect((await rows(sql`select state from webhook_deliveries where record_id = 'BK-LEASE'`))[0].state).toBe("cancelled");
    expect(await event("BK-AFTER")).toBe(0);
    const v = await webhooksView(admin);
    expect(v.endpoints).toEqual([]);
    expect(v.tries).toHaveLength(Math.min(50, events + 7));
    expect(v.triesTotal).toBe(Number((await rows(sql`select count(*)::int as c from webhook_attempts where org_id = ${admin.orgId}::uuid`))[0].c));
    await expect(removeWebhook(admin, { endpointId: endpoint }, key())).rejects.toMatchObject({ status: 404 });
  });

  it("Export CSV (B143) holds every try the retry log keeps, newest first, the same rows as the screen, without the address; it is audited", async () => {
    // 1,100 more fictional tries at one instant: past the screen's 50 and across the file's 1,000-row pages, all ties in time
    const [one] = await rows(sql`select id from webhook_deliveries where org_id = ${admin.orgId}::uuid and record_id = 'BK-RETRY'`);
    await ownerDb().execute(sql`insert into webhook_attempts (org_id, delivery_id, attempt, at, http_status, error, duration_ms)
      select ${admin.orgId}::uuid, ${one.id}::uuid, 100 + g, now() - interval '1 day', 503, null, 9 from generate_series(1, 1100) g`);
    const view = await webhooksView(admin), shown = view.tries;
    const r = await webhookTriesCsv(admin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("time_utc,event,endpoint,endpoint_id,delivery_id,attempt,http_status,result,duration_ms,delivery_state,next_try_utc");
    const all = Number((await rows(sql`select count(*)::int as c from webhook_attempts where org_id = ${admin.orgId}::uuid`))[0].c);
    expect(all).toBeGreaterThan(1100);
    expect(new Set(lines.slice(1).map((l) => l.split(",").slice(4, 6).join(":"))).size, "no try twice, none skipped").toBe(all);
    expect(r.rows).toBe(all);
    expect(lines.length - 1).toBe(all);
    // B381: the screen lists 50 and counts every try the file holds
    expect(shown).toHaveLength(50);
    expect(view.triesTotal).toBe(all);
    // the screen's 50, in the screen's order: time, event, delivery:attempt
    expect(lines.slice(1, 1 + shown.length).map((l) => { const c = l.split(","); return [c[0], c[1], `${c[4]}:${c[5]}`]; })).toEqual(shown.map((x) => [x.at, x.event, x.id]));
    expect(lines.filter((l) => l.includes(",503,503,")).length).toBe(6 + 1100);
    expect(lines.some((l) => l.includes(",No answer in 5 s,"))).toBe(true);
    expect(lines.every((l, i) => i === 0 || l.split(",")[2] === "ops…/clearline")).toBe(true);
    expect(r.body).not.toContain("ops.example.com");
    expect(r.sha256).toBe(createHash("sha256").update(r.body).digest("hex"));
    const [rec] = await ownerDb().select().from(t.auditEvents).where(and(eq(t.auditEvents.orgId, admin.orgId), eq(t.auditEvents.action, "webhook_log_exported"))).orderBy(desc(t.auditEvents.seq)).limit(1);
    expect(rec.actorUserId).toBe(admin.userId);
    expect(rec.details).toMatchObject({ format: "csv", counts: { rows: all }, sha256: r.sha256 });
  });

  it("Export CSV is refused to Finance and to a scoped Admin; the route needs a session", async () => {
    await expect(webhookTriesCsv(finance)).rejects.toMatchObject({ status: 403 });
    await expect(webhookTriesCsv({ ...admin, entityScope: ["ENT-SG-01"] })).rejects.toMatchObject({ status: 403 });
    const res = await exportTries(new Request("http://127.0.0.1/api/control/merchant/exports/webhook-deliveries"));
    expect([401, 403]).toContain(res.status);
    expect(await res.text()).not.toContain("payment.matched");
  });
});

describe("Developers > Webhook endpoints and API keys Export CSV (B192)", () => {
  it("endpoints: the screen's endpoints, short address and id only, never the secret; audited", async () => {
    const view = await webhooksView(admin);
    const r = await webhookEndpointsCsv(admin);
    const lines = r.body.trimEnd().split("\r\n");
    expect(lines[0]).toBe("endpoint,endpoint_id,events,created_utc,created_by,tries_24h,answered_2xx_24h,success_24h");
    expect(lines.slice(1).map((l) => l.split(",")[1])).toEqual(view.endpoints.map((e) => e.id));
    expect(r.rows).toBe(view.endpoints.length);
    for (const e of view.endpoints) expect(r.body).not.toContain(e.url);
    expect(r.body).not.toMatch(/whsec_|ce1\./);
    const [rec] = await ownerDb().select().from(t.auditEvents).where(and(eq(t.auditEvents.orgId, admin.orgId), eq(t.auditEvents.action, "webhook_endpoints_exported"))).orderBy(desc(t.auditEvents.seq)).limit(1);
    expect(rec.actorUserId).toBe(admin.userId);
    expect(rec.details).toMatchObject({ format: "csv", counts: { rows: view.endpoints.length }, sha256: createHash("sha256").update(r.body).digest("hex") });
  });

  it("API keys: masked only, never the key or its fingerprint; audited", async () => {
    const made = await createApiKey(admin, { name: "Fictional ERP reader", scopes: ["transfers:read"], days: "90" }, key());
    const secret = made.body.key!;
    const r = await apiKeysCsv(admin);
    expect(r.body.split("\r\n")[0]).toBe("name,key,scopes,status,created_utc,created_by,last_used_utc,expires_utc");
    expect(r.body).toContain("Fictional ERP reader");
    expect(r.body).toContain(`${secret.slice(0, 12)}${"•".repeat(12)}${secret.slice(-4)}`);
    expect(r.body).not.toContain(secret);
    const [{ key_sha256 }] = await rows(sql`select key_sha256 from api_keys where id = ${made.body.id}`);
    expect(r.body).not.toContain(String(key_sha256));
    const [rec] = await ownerDb().select().from(t.auditEvents).where(and(eq(t.auditEvents.orgId, admin.orgId), eq(t.auditEvents.action, "api_keys_exported"))).orderBy(desc(t.auditEvents.seq)).limit(1);
    expect(rec.details).toMatchObject({ format: "csv", counts: { rows: r.rows } });
  });

  it("both are refused to Finance and to a scoped Admin; the routes need a session", async () => {
    for (const run of [webhookEndpointsCsv, apiKeysCsv]) {
      await expect(run(finance)).rejects.toMatchObject({ status: 403 });
      await expect(run({ ...admin, entityScope: ["ENT-SG-01"] })).rejects.toMatchObject({ status: 403 });
    }
    for (const [get, path] of [[exportEndpoints, "webhook-endpoints"], [exportKeys, "api-keys"]] as const) {
      const res = await get(new Request(`http://127.0.0.1/api/control/merchant/exports/${path}`));
      expect([401, 403]).toContain(res.status);
      expect(await res.text()).not.toMatch(/endpoint_id|expires_utc/);
    }
  });
});
