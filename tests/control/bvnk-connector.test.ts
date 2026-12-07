/**
 * feat/bvnk: the BVNK connector against PostgreSQL 16 and a LOCAL BVNK stand-in (fictional; no external network, no
 * sandbox keys). Covers: connect (credentials stored only encrypted under CLEARLINE_KMS_KEYS), Pull now with a date
 * range (Hawk-signed), dedup against a CSV import of the same payment, the webhook (x-signature verified, unsigned and
 * wrongly signed deliveries refused, a verified one processed by the next pull), and errors in the sync log.
 * Every value is fictional; the KMS key below is a test-only random-looking constant.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed, PASSWORD } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { standinGet } from "../clearline/provider-api/standin";
import { BVNK_CREDS, BVNK_WALLET, bvnkRecord, startBvnkStandIn, type BvnkStandIn } from "../clearline/provider-api/bvnk-standin";
import { closeDatabase } from "../../src/server/db/client";
import { createUser, grantMembership } from "../../src/server/admin";
import { AccessDenied, type TenantContext } from "../../src/server/tenant";
import { RequestRefused } from "../../src/server/errors";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { ingestAdapterOutput } from "../../src/server/merchant";
import {
  connectorPanel, createProviderConnection, listProviderPulls, pullProviderConnection, saveConnectorTemplate, setProviderCredentials,
} from "../../src/server/provider-api";
import { POST as webhookRoute } from "../../src/app/api/control/provider-webhooks/[connectionId]/route";
import { bvnk } from "../../src/lib/clearline/provider-api";
import type { Mapping } from "../../src/lib/clearline/mapping";

const TEST_KMS = `test-kek:${Buffer.alloc(32, 7).toString("base64")}`;
const ENV = { CLEARLINE_PROVIDER_API: "1", CLEARLINE_KMS_KEYS: TEST_KMS };
let s: LiveSeed;
let standin: BvnkStandIn;
let n = 0;
const key = () => `bvnk-key-${++n}-${Date.now()}`;
const captured: string[] = [];
const deps = () => ({ pull: { get: standinGet, sleep: async () => undefined, random: () => 0.5 }, connectorHost: standin.host });
let finB: TenantContext, adminB: TenantContext;
let connectionId = "";

async function refused(p: Promise<unknown>, code: string) {
  try { await p; } catch (e) {
    if (e instanceof RequestRefused) { expect(e.code).toBe(code); return; }
    if (e instanceof AccessDenied) { expect(`ACCESS_${e.status}`).toBe(code); return; }
    throw e;
  }
  throw new Error(`expected refusal ${code}`);
}
const rows = async (q: ReturnType<typeof sql>) => (await ownerDb().execute(q)).rows as Record<string, unknown>[];

/** The AE scenario's payments as BVNK transactions (the assumed payment-object shape). */
const aeAsBvnk = () => sc.AE.orders.map((o) => bvnkRecord({
  uuid: o.payment!.id, reference: o.orderId, status: "COMPLETE", fiat: "AED", invoice: o.invoice, credited: o.payment!.credited, quoted: o.quoted,
  received: o.payment!.received, rate: o.payment!.exec, fee: o.payment!.fee, address: o.address, hash: sc.hash(o.payment!.txIndex),
  created: o.created, expires: o.expires, paidAt: o.payment!.paidAt,
}));
/** A transaction on another day (outside the first pull's range). */
const later = bvnkRecord({ uuid: "P-AE-LATER", reference: "AE-3099", status: "PENDING", fiat: "AED", invoice: "367.25", credited: "0", quoted: "100", received: "0", rate: "3.6725", fee: "0",
  address: sc.tron(39), created: "2026-11-25T04:00:00.000Z", expires: "2026-11-25T04:30:00.000Z" });

/** The same AE-3001 payment as a CSV a merchant exported from BVNK's portal and uploaded by hand. */
const CSV_HEADERS = ["Merchant Reference", "Transaction UUID", "Currency", "Amount", "Credited", "Quoted", "Paid", "Paid Currency", "Protocol", "Address", "Rate", "Fee", "Payment Status", "Transaction Hash", "Created", "Expiry", "Confirmed"];
function csvOfFirst(): Uint8Array {
  const o = sc.AE.orders[0], p = o.payment!;
  const row = [o.orderId, p.id, "AED", o.invoice, p.credited, o.quoted, p.received, "USDT", "TRX", o.address, p.exec, p.fee, "COMPLETE", sc.hash(p.txIndex), o.created, o.expires, p.paidAt];
  return new TextEncoder().encode(`${CSV_HEADERS.join(",")}\n${row.join(",")}\n`);
}
const CSV_MAPPING: Mapping = {
  fileType: "provider_export",
  columns: {
    order_id: { header: "Merchant Reference" }, payment_id: { header: "Transaction UUID" }, currency: { header: "Currency" }, invoice_amount: { header: "Amount" },
    credited_fiat: { header: "Credited" }, quoted_token_amount: { header: "Quoted" }, received_token_amount: { header: "Paid" }, token_symbol: { header: "Paid Currency" },
    network: { header: "Protocol" }, token_contract: { derive: "network_and_symbol" }, deposit_address: { header: "Address" }, executed_rate: { header: "Rate" }, fee: { header: "Fee" },
    status: { header: "Payment Status", statusValueMap: { COMPLETE: "paid" } }, tx_hash: { header: "Transaction Hash" }, created_at: { header: "Created" }, expires_at: { header: "Expiry" }, paid_at: { header: "Confirmed" },
  },
};
async function confirmAndNormalise(ctx: TenantContext, uploadId: string) {
  const v = (await validateUpload(ctx, uploadId, key())).body;
  await decideUpload(ctx, uploadId, { decision: "confirm", reason: "Checked against BVNK (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  return (await normaliseUpload(ctx, uploadId, key())).body;
}
const webhook = (id: string, body: string, signature: string | null) => webhookRoute(
  new Request(`http://localhost/api/control/provider-webhooks/${id}`, { method: "POST", headers: { "content-type": "application/json", ...(signature !== null ? { "x-signature": signature } : {}) }, body }),
  { params: Promise.resolve({ connectionId: id }) });
const paymentRows = (id: string) => rows(sql`select provider_payment_id from provider_payment_records where provider_payment_id = ${id}`);

beforeAll(async () => {
  useTestStorage(true);
  Object.assign(process.env, ENV);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb());
  const adminId = await createUser(ownerDb(), { email: "admin@live-b.example", name: "admin (fictional)", password: PASSWORD });
  await grantMembership(ownerDb(), { orgSlug: s.slugs.b, email: "admin@live-b.example", role: "admin" });
  s.users["admin@live-b.example"] = adminId;
  [finB, adminB] = await Promise.all([liveCtx(s, "finance@live-b.example", "b"), liveCtx(s, "admin@live-b.example", "b")]);
  standin = await startBvnkStandIn([...aeAsBvnk(), later]);
  await ingestAdapterOutput(finB, sc.AE.entityId, { transfers: sc.observedTransfers(sc.AE) }, key(), { finalised: () => true });
  for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { captured.push(a.map(String).join(" ")); });
});
afterAll(async () => {
  vi.restoreAllMocks();
  for (const k of Object.keys(ENV)) delete process.env[k];
  await standin?.close();
  await closeDatabase(); await closeOwner();
});

const connectInput = (creds: Record<string, unknown> = BVNK_CREDS) => ({
  connector: "bvnk" as const, entityId: sc.AE.entityId, name: "BVNK (AE)", settings: { environment: "sandbox", walletId: BVNK_WALLET }, credentials: creds,
});

describe("connect BVNK: credentials stored only encrypted", () => {
  it("is refused without a KMS key, for Finance, without the mapping, and with malformed credentials", async () => {
    delete process.env.CLEARLINE_KMS_KEYS;
    await refused(createProviderConnection(adminB, connectInput(), key()), "CREDENTIALS_NEED_KMS");
    process.env.CLEARLINE_KMS_KEYS = TEST_KMS;
    await refused(createProviderConnection(finB, connectInput(), key()), "ACCESS_403");
    await refused(createProviderConnection(adminB, connectInput({ hawkId: "x" }), key()), "CREDENTIALS_INVALID");
    await refused(createProviderConnection(adminB, { ...connectInput(), settings: { environment: "sandbox", walletId: "bad wallet" } }, key()), "CONNECTION_CONFIG_INVALID");
  });

  it("needs the BVNK mapping saved by Finance first; then the Admin connects and no secret is stored in plain text", async () => {
    await refused(createProviderConnection(adminB, connectInput(), key()), "NO_MAPPING_TEMPLATE");
    await saveConnectorTemplate(finB, "bvnk", key());
    const c = await createProviderConnection(adminB, connectInput(), key());
    expect(c.status).toBe(201);
    connectionId = c.body.id;
    expect(c.body).toMatchObject({ connector: "bvnk", apiKeyRef: null, credentials: { set: true, webhookSecretSet: true } });
    const stored = await rows(sql`select kek_id, sealed, webhook_secret_set from provider_api_credentials where connection_id = ${connectionId}`);
    expect(stored).toHaveLength(1);
    const dump = JSON.stringify(await rows(sql`select * from provider_api_credentials`)) + JSON.stringify(await rows(sql`select * from provider_api_connections`)) + JSON.stringify(await rows(sql`select * from audit_events`));
    for (const secret of [BVNK_CREDS.hawkKey, BVNK_CREDS.webhookSecret]) expect(dump).not.toContain(secret);
    expect(String(stored[0].sealed)).toMatch(/^lk1\./);
    // the database refuses a credential that is not in the sealed format
    await expect(ownerDb().execute(sql`update provider_api_credentials set sealed = 'plain-text-key' where connection_id = ${connectionId}`)).rejects.toThrow();
  });
});

describe("Pull now with a date range; dedup against a CSV import", () => {
  it("refuses a pull without a range, or a range in the future", async () => {
    await refused(pullProviderConnection(finB, connectionId, key(), deps()), "RANGE_INVALID");
    await refused(pullProviderConnection(finB, connectionId, key(), deps(), { from: "2026-11-20", to: "2099-01-01" }), "RANGE_INVALID");
    await refused(pullProviderConnection(finB, connectionId, key(), deps(), { from: "2026-11-21", to: "2026-11-20" }), "RANGE_INVALID");
  });

  it("a payment already imported by CSV is not created a second time by the pull", async () => {
    const up = await createUpload(finB, { entityId: sc.AE.entityId, fileType: "provider_export", fileName: "bvnk-portal-export.csv", bytes: csvOfFirst() }, key());
    await setUploadMapping(finB, up.upload.id, { mapping: CSV_MAPPING }, key());
    const csv = await confirmAndNormalise(finB, up.upload.id);
    expect(csv.counts.created).toBe(1);
    expect(await paymentRows("P-AE-1")).toHaveLength(1);

    const before = standin.requests.length;
    const r = await pullProviderConnection(finB, connectionId, key(), deps(), { from: "2026-11-20", to: "2026-11-20" });
    expect(r.status).toBe(201);
    // the request: Hawk-signed, the wallet, the date range, page 0 of 100
    const req = standin.requests.slice(before);
    expect(req.length).toBeGreaterThan(0);
    expect(req.every((x) => x.hawkOk)).toBe(true);
    expect(req[0].query).toMatchObject({ walletId: BVNK_WALLET, filterMode: "CREATED_AT", startDate: "2026-11-20", endDate: "2026-11-20", page: "0", size: "100" });
    // only the two transactions of that day (the 2026-11-25 one is outside the range)
    expect(r.body.pull).toMatchObject({ status: "succeeded", records: 2, rangeFrom: "2026-11-20", rangeTo: "2026-11-20", errorCode: null });
    expect(r.body.upload!.counts.rejected).toBe(0);

    const norm = await confirmAndNormalise(finB, r.body.upload!.id);
    expect(norm.counts.conflict).toBe(0);
    expect(await paymentRows("P-AE-1")).toHaveLength(1); // still one: the CSV's
    expect(await paymentRows("P-AE-2")).toHaveLength(1); // new from the API

    // the same range again: nothing new is created
    const again = await pullProviderConnection(finB, connectionId, key(), deps(), { from: "2026-11-20", to: "2026-11-20" });
    expect(["unchanged", "succeeded"]).toContain(again.body.pull.status);
    if (again.body.upload) await confirmAndNormalise(finB, again.body.upload.id);
    expect(await paymentRows("P-AE-1")).toHaveLength(1);
    expect(await paymentRows("P-AE-2")).toHaveLength(1);
  });
});

describe("webhook: BVNK's x-signature", () => {
  const event = (eventId: string, data: unknown) => JSON.stringify({ event: "bvnk:payment:status-change", eventId, timestamp: "2026-11-25T04:10:00Z", data });
  const webhookOnly = bvnkRecord({ uuid: "P-AE-HOOK", reference: "AE-3077", status: "PENDING", fiat: "AED", invoice: "734.50", credited: "0", quoted: "200", received: "0", rate: "3.6725", fee: "0",
    address: sc.tron(38), created: "2026-11-26T04:00:00.000Z", expires: "2026-11-26T04:30:00.000Z" });

  it("refuses unsigned, malformed and wrongly signed deliveries (same answer, audited)", async () => {
    const body = event("evt-fict-0001", JSON.parse(webhookOnly));
    expect((await webhook(connectionId, body, null)).status).toBe(400);
    expect((await webhook(connectionId, body, "not-a-signature")).status).toBe(400);
    expect((await webhook(connectionId, body, bvnk.signBvnkWebhook("some-other-secret-000", body))).status).toBe(400);
    // a signature over different bytes
    expect((await webhook(connectionId, body, bvnk.signBvnkWebhook(BVNK_CREDS.webhookSecret, body + " "))).status).toBe(400);
    expect(await rows(sql`select 1 from provider_webhook_events where connection_id = ${connectionId}`)).toHaveLength(0);
  });

  it("accepts a correctly signed delivery once, keeps its payload encrypted, and the next pull processes it", async () => {
    const body = event("evt-fict-0002", JSON.parse(webhookOnly));
    const sig = bvnk.signBvnkWebhook(BVNK_CREDS.webhookSecret, body);
    expect((await webhook(connectionId, body, sig)).status).toBe(200);
    expect((await webhook(connectionId, body, sig)).status).toBe(200); // BVNK retries: not stored twice
    const ev = await rows(sql`select event_id, payload_sealed, pull_id from provider_webhook_events where connection_id = ${connectionId}`);
    expect(ev).toHaveLength(1);
    expect(String(ev[0].payload_sealed)).not.toContain("AE-3077");
    expect(ev[0].pull_id).toBeNull();

    // a range with no API record for the webhook's transaction: it is still pulled, as one more record
    const r = await pullProviderConnection(finB, connectionId, key(), deps(), { from: "2026-11-26", to: "2026-11-26" });
    expect(r.body.pull).toMatchObject({ status: "succeeded", records: 1, eventsConsumed: 1 });
    const v = (await validateUpload(finB, r.body.upload!.id, key())).body;
    expect(v.counts.rows).toBe(1);
    expect((await rows(sql`select pull_id from provider_webhook_events where connection_id = ${connectionId}`))[0].pull_id).not.toBeNull();
  });
});

describe("sync log: last sync, counts and errors", () => {
  it("a pull the provider refuses is shown as failed with its error, and the last successful sync stays visible", async () => {
    await refused(setProviderCredentials(finB, connectionId, { ...BVNK_CREDS, hawkKey: "wrong-hawk-key-0000000" }, key()), "ACCESS_403");
    await setProviderCredentials(adminB, connectionId, { ...BVNK_CREDS, hawkKey: "wrong-hawk-key-0000000" }, key());
    await refused(pullProviderConnection(finB, connectionId, key(), deps(), { from: "2026-11-20", to: "2026-11-25" }), "PROVIDER_PULL_FAILED");

    const panel = await connectorPanel(finB, "bvnk");
    expect(panel).toMatchObject({ connector: "bvnk", label: "BVNK", enabled: true, kmsConfigured: true, templateSaved: true });
    const conn = panel.connections.find((c) => c.id === connectionId)!;
    expect(conn.lastPull).toMatchObject({ status: "failed", errorCode: "unauthorised", rangeFrom: "2026-11-20", rangeTo: "2026-11-25" });
    expect(conn.lastPull!.errorMessage).toMatch(/refused/i);
    expect(conn.lastSuccess).not.toBeNull();
    expect(conn.pulls.filter((p) => p.status === "succeeded").length).toBeGreaterThanOrEqual(2);
    expect(conn.webhookPath).toBe(`/api/control/provider-webhooks/${connectionId}`);
    const pulls = await listProviderPulls(finB, connectionId);
    expect(pulls.pulls[0]).toMatchObject({ status: "failed", errorCode: "unauthorised" });
    // the rotation fixed back: the pull works again
    await setProviderCredentials(adminB, connectionId, BVNK_CREDS, key());
    const ok = await pullProviderConnection(finB, connectionId, key(), deps(), { from: "2026-11-25", to: "2026-11-25" });
    expect(ok.body.pull.status).toBe("succeeded");
  });

  it("never logs a credential", () => {
    const all = captured.join("\n");
    for (const secret of [BVNK_CREDS.hawkKey, BVNK_CREDS.webhookSecret, "wrong-hawk-key-0000000"]) expect(all).not.toContain(secret);
  });
});
