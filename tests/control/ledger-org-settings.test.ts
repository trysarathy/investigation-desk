/**
 * Platform plan C2: what Clearline keeps about the connected ledger organisation for posting (POSTING_RULES.md §11):
 * its timezone (IANA, null when unknown) next to its base currency, and the accounts only posting uses (realised FX,
 * rounding) in the account map. Local stand-in Xero (fictional organisations, loopback only), real PostgreSQL.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import type { TenantContext } from "../../src/server/tenant";
import { chooseLedgerTenant, completeLedgerConnect, disconnectLedger, ledgerAccountMap, listLedgerConnections, setLedgerAccountMap, startLedgerConnect } from "../../src/server/ledger-connect";
import { startXeroStandin, type Standin } from "../../scripts/ledger/standin-server";

let s: LiveSeed;
let admin: TenantContext, fin: TenantContext;
let xero: Standin;
const saved: Record<string, string | undefined> = {};
const KEYS = ["CLEARLINE_LEDGER_ENV", "XERO_CLIENT_ID", "XERO_CLIENT_SECRET", "CLEARLINE_XERO_STANDIN_URL", "CLEARLINE_LEDGER_TOKEN_KEY", "CLEARLINE_ORIGIN"];
const row = async (id: string) => (await ownerDb().select().from(t.ledgerConnections).where(eq(t.ledgerConnections.id, id)))[0];

async function connectXero(ctx: TenantContext): Promise<string> {
  const st = await startLedgerConnect(ctx, { provider: "xero" });
  const r = await fetch(st.authorizeUrl, { redirect: "manual" });
  const q = Object.fromEntries(new URL(r.headers.get("location")!).searchParams);
  const done = await completeLedgerConnect(q as { state: string }, st.browserBinding);
  if (done.status === "choose_tenant") await chooseLedgerTenant(ctx, { connectionId: done.connectionId, tenantId: xero.orgs[0].tenantId });
  return done.connectionId;
}

beforeAll(async () => {
  useTestStorage();
  for (const k of KEYS) saved[k] = process.env[k];
  xero = await startXeroStandin({ port: 4175, clientId: "standin-xero-client" });
  Object.assign(process.env, { CLEARLINE_LEDGER_ENV: "standin", XERO_CLIENT_ID: "standin-xero-client", CLEARLINE_XERO_STANDIN_URL: xero.url,
    CLEARLINE_LEDGER_TOKEN_KEY: randomBytes(32).toString("base64"), CLEARLINE_ORIGIN: process.env.CLEARLINE_ORIGIN ?? "http://127.0.0.1:4160" });
  delete process.env.XERO_CLIENT_SECRET;
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb(), "-os");
  admin = await liveCtx(s, "admin@live-a.example", "a");
  fin = await liveCtx(s, "finance@live-a.example", "a");
});
afterAll(async () => {
  await xero?.close();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await closeDatabase(); await closeOwner();
});

describe("C2: the ledger organisation's settings for posting", () => {
  it("stores the organisation's timezone (IANA) with its base currency and shows it", async () => {
    const id = await connectXero(admin);
    expect(await row(id)).toMatchObject({ status: "active", baseCurrency: "SGD", orgTimezone: "Asia/Singapore" });
    expect((await listLedgerConnections(fin)).find((c) => c.id === id)).toMatchObject({ orgTimezone: "Asia/Singapore" });
    await disconnectLedger(admin, { connectionId: id });
  });

  it("a timezone Clearline does not know is stored as unknown, never guessed", async () => {
    xero.orgs[0].timezone = "MARSSTANDARDTIME";
    const id = await connectXero(admin);
    expect(await row(id)).toMatchObject({ status: "active", orgTimezone: null });
    xero.orgs[0].timezone = undefined;
    await disconnectLedger(admin, { connectionId: id });
  });

  it("maps the accounts only posting uses (realised FX, rounding) and unrealised FX", async () => {
    const id = await connectXero(admin);
    expect(await setLedgerAccountMap(fin, { connectionId: id, accounts: { realised_fx: "498", rounding: "860", unrealised_fx: "499" } })).toEqual({ connectionId: id, mapped: 3 });
    expect(await ledgerAccountMap(fin, id)).toEqual({ realised_fx: "498", rounding: "860", unrealised_fx: "499" });
    await expect(setLedgerAccountMap(fin, { connectionId: id, accounts: { suspense: "999" } as never })).rejects.toThrow();
  });
});
