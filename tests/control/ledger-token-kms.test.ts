/**
 * Platform plan C2: ledger OAuth tokens sealed under the organisation's KMS data key (org-keys.ts), not the single
 * CLEARLINE_LEDGER_TOKEN_KEY. Tokens sealed before C2 still open and are sealed again under the KMS on the next refresh.
 * Local stand-in Xero (fictional organisations, loopback only) and a real PostgreSQL; the KMS is the local stand-in.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { RequestRefused } from "../../src/server/errors";
import { withTenant, type TenantContext } from "../../src/server/tenant";
import { chooseLedgerTenant, completeLedgerConnect, disconnectLedger, ledgerSession, startLedgerConnect } from "../../src/server/ledger-connect";
import { tokenCipher } from "../../src/server/ledger-token-cipher";
import { clearKeyCache } from "../../src/server/crypto/org-keys";
import { LocalKms, setKmsForTests } from "../../src/server/crypto/kms";
import { open as openLegacy } from "../../src/lib/accounting/connect/seal";
import { startXeroStandin, type Standin } from "../../scripts/ledger/standin-server";

let s: LiveSeed;
let admin: TenantContext, fin: TenantContext;
let xero: Standin;
const saved: Record<string, string | undefined> = {};
const KEYS = ["CLEARLINE_LEDGER_ENV", "XERO_CLIENT_ID", "XERO_CLIENT_SECRET", "CLEARLINE_XERO_STANDIN_URL", "CLEARLINE_LEDGER_TOKEN_KEY", "CLEARLINE_ORIGIN", "CLEARLINE_KMS_KEYS"];
const KMS = new LocalKms([["c2-test-k1", randomBytes(32)]]); // one master key for the whole file
const kms = () => KMS;
const row = async (id: string) => (await ownerDb().select().from(t.ledgerConnections).where(eq(t.ledgerConnections.id, id)))[0];
const orgKeys = async (orgId: string) => Number(((await ownerDb().execute(sql`select count(*)::int as n from org_data_keys where org_id = ${orgId}`)).rows[0] as { n: number }).n);

async function connectXero(ctx: TenantContext): Promise<string> {
  const st = await startLedgerConnect(ctx, { provider: "xero" });
  const r = await fetch(st.authorizeUrl, { redirect: "manual" });
  const q = Object.fromEntries(new URL(r.headers.get("location")!).searchParams);
  const done = await completeLedgerConnect(q as { state: string }, st.browserBinding);
  if (done.status === "choose_tenant") await chooseLedgerTenant(ctx, { connectionId: done.connectionId, tenantId: xero.orgs[0].tenantId });
  return done.connectionId;
}
async function retire(ctx: TenantContext, id: string) { await disconnectLedger(ctx, { connectionId: id }); }

beforeAll(async () => {
  useTestStorage();
  for (const k of KEYS) saved[k] = process.env[k];
  xero = await startXeroStandin({ port: 4173, clientId: "standin-xero-client" });
  Object.assign(process.env, { CLEARLINE_LEDGER_ENV: "standin", XERO_CLIENT_ID: "standin-xero-client", CLEARLINE_XERO_STANDIN_URL: xero.url, CLEARLINE_ORIGIN: process.env.CLEARLINE_ORIGIN ?? "http://127.0.0.1:4160" });
  delete process.env.XERO_CLIENT_SECRET;
  delete process.env.CLEARLINE_KMS_KEYS;
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb(), "-kt");
  admin = await liveCtx(s, "admin@live-a.example", "a");
  fin = await liveCtx(s, "finance@live-a.example", "a");
});
afterAll(async () => {
  setKmsForTests(undefined); clearKeyCache();
  await xero?.close();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await closeDatabase(); await closeOwner();
});

describe("C2: ledger tokens under the organisation's KMS key", () => {
  it("with a KMS and no CLEARLINE_LEDGER_TOKEN_KEY, connects and seals every token under the organisation's data key", async () => {
    delete process.env.CLEARLINE_LEDGER_TOKEN_KEY;
    setKmsForTests(kms());
    const id = await connectXero(admin);
    const r = await row(id);
    expect(r.status).toBe("active");
    for (const v of [r.accessTokenSealed, r.refreshTokenSealed]) expect(v).toMatch(/^ce1\.1\./);
    expect(await orgKeys(s.orgs.a)).toBeGreaterThanOrEqual(2); // data + index key, wrapped by the KMS
    const tc = await withTenant({ userId: admin.userId, orgId: admin.orgId }, (tx) => tokenCipher(tx, admin.orgId));
    expect(tc.kind).toBe("kms");
    const at = { orgId: s.orgs.a, connectionId: id, field: "access_token" as const };
    expect(tc.open(r.accessTokenSealed!, at).length).toBeGreaterThan(20);
    // bound to its place: another field, another connection or another organisation does not open it
    expect(() => tc.open(r.accessTokenSealed!, { ...at, field: "refresh_token" })).toThrow();
    expect(() => tc.open(r.accessTokenSealed!, { ...at, connectionId: s.orgs.b })).toThrow();
    expect(() => tc.open(r.accessTokenSealed!, { ...at, orgId: s.orgs.b })).toThrow();
    expect(await (await ledgerSession(fin, id)).accessToken()).toBe(tc.open(r.accessTokenSealed!, at));
    await retire(admin, id);
  });

  it("a token sealed with the old key still opens, and is sealed under the KMS at the next refresh", async () => {
    setKmsForTests(null);
    process.env.CLEARLINE_LEDGER_TOKEN_KEY = randomBytes(32).toString("base64");
    const id = await connectXero(admin);
    const before = await row(id);
    expect(before.accessTokenSealed).toMatch(/^v1\./);
    const oldAccess = openLegacy(before.accessTokenSealed!, { orgId: s.orgs.a, connectionId: id, field: "access_token" });

    setKmsForTests(kms()); clearKeyCache();
    expect(await (await ledgerSession(fin, id)).accessToken()).toBe(oldAccess); // opens the old token
    const later = Date.now() + 29 * 60_000; // the stand-in's access token lives 30 minutes
    const fresh = await (await ledgerSession(fin, id, { now: () => later })).accessToken();
    expect(fresh).not.toBe(oldAccess);
    const after = await row(id);
    for (const v of [after.accessTokenSealed, after.refreshTokenSealed]) expect(v).toMatch(/^ce1\./);

    // the old key can now be removed: the connection keeps working
    delete process.env.CLEARLINE_LEDGER_TOKEN_KEY;
    expect(await (await ledgerSession(fin, id, { now: () => later })).accessToken()).toBe(fresh);
    await retire(admin, id);
  });

  it("a KMS token whose key is gone asks for Reconnect instead of failing silently; with no key at all nothing connects", async () => {
    setKmsForTests(kms()); clearKeyCache();
    const id = await connectXero(admin);
    setKmsForTests(null); clearKeyCache();
    process.env.CLEARLINE_LEDGER_TOKEN_KEY = randomBytes(32).toString("base64");
    await expect(ledgerSession(fin, id)).rejects.toSatisfy((e: unknown) => e instanceof RequestRefused && e.code === "LEDGER_RECONNECT");
    expect((await row(id)).status).toBe("needs_reconnect");
    delete process.env.CLEARLINE_LEDGER_TOKEN_KEY;
    await expect(startLedgerConnect(admin, { provider: "xero" })).rejects.toSatisfy((e: unknown) => e instanceof RequestRefused && e.code === "LEDGER_NOT_CONFIGURED");
  });
});
