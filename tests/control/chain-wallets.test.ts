/**
 * v3 Step 10 (B41, PR 3/3): the chain reader reads an entity's listed wallets (entity_wallets) as well as the deposit
 * addresses issued for its orders, against PostgreSQL 16 with a recorded client (never the network). A transfer to a
 * listed wallet becomes a chain fact; with no provider record or deposit address explaining it, the engine leaves it
 * for a person (an unattributed receipt), never an automatic match. Every value is fictional.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { withTenant, type TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { verifyChainForEntity } from "../../src/server/chain-verify";
import { loadReconcileInput } from "../../src/server/merchant-store";
import { reconcile } from "../../src/lib/clearline/merchant";
import { RecordingChainClient, recordingOf } from "../../src/lib/clearline/merchant/chain";
import type { ChainTransfer } from "../../src/lib/clearline/merchant/types";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `cw-key-${++n}-${Date.now()}`;
const NOW = new Date("2026-11-21T00:00:00.000Z");
const WALLET = sc.tron(77);
const REMOVED = sc.tron(78);

async function pipeline(c: TenantContext, entityId: string, fileType: "orders_invoices" | "provider_export", fileName: string, bytes: Uint8Array, mapping: Mapping) {
  const up = await createUpload(c, { entityId, fileType, fileName, bytes }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(c, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(c, up.upload.id, key());
}

/** The SG payments a reader saw, plus one 250 USDT transfer to the listed wallet and one to a removed wallet. */
const chain = (): ChainTransfer[] => {
  const seen = sc.observedTransfers(sc.SG);
  return [...seen,
    { ...seen[0], txHash: sc.hash(7_701), logIndex: 0, from: sc.tron(950), to: WALLET, amountBaseUnits: 250_000_000n, block: 70_200, timestamp: "2026-11-10T02:00:00.000Z" },
    { ...seen[0], txHash: sc.hash(7_801), logIndex: 0, from: sc.tron(951), to: REMOVED, amountBaseUnits: 90_000_000n, block: 70_201, timestamp: "2026-11-10T03:00:00.000Z" }];
};
const client = () => new RecordingChainClient(recordingOf(chain()), { now: NOW.toISOString() });

let ops: TenantContext;
beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb());
  const fin = await liveCtx(s, "finance@live-a.example", "a");
  ops = await liveCtx(s, "ops@live-a.example", "a");
  await pipeline(fin, sc.SG.entityId, "orders_invoices", "orders.csv", sc.sgOrdersCsv(), sc.SG_ORDERS_MAPPING);
  await pipeline(ops, sc.SG.entityId, "provider_export", "export.csv", sc.sgExportCsv(), sc.SG_EXPORT_MAPPING);
  // listed as Setup would (prov_add_entity_wallet); the owner writes them directly here
  const db = ownerDb();
  await db.execute(sql`insert into entity_wallets (org_id, entity_id, network, address, label, created_at)
    values (${s.orgs.a}, ${sc.SG.entityId}, 'tron', ${WALLET}, 'Customer receipts (fictional)', '2026-11-05T00:00:00Z')`);
  await db.execute(sql`insert into entity_wallets (org_id, entity_id, network, address, label, status, created_at, removed_at)
    values (${s.orgs.a}, ${sc.SG.entityId}, 'tron', ${REMOVED}, 'Old receipts (fictional)', 'removed', '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z')`);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("chain reader: listed wallets (B41)", () => {
  it("a chain-check job scoped to some payments reads only their own deposit addresses, not the listed wallets", async () => {
    const calls: string[] = [];
    const inner = client();
    const r = await verifyChainForEntity(ops, sc.SG.entityId, { mode: "recorded", incoming: (net, a, f, to) => { calls.push(a); return inner.incoming(net, a, f, to); }, transfer: (net, h) => inner.transfer(net, h) },
      { now: NOW, orderIds: ["SG-1001"] });
    expect(calls).not.toContain(WALLET);
    expect(r.addresses).toBe(1);
  });

  it("reads an active listed wallet (from a day before the earliest invoice) and stores its transfer as a chain fact; a removed wallet is not read", async () => {
    const reads: { address: string; fromMs: number }[] = [];
    const inner = client();
    const r = await verifyChainForEntity(ops, sc.SG.entityId, { mode: "recorded", incoming: (net, a, f, to) => { reads.push({ address: a, fromMs: f }); return inner.incoming(net, a, f, to); }, transfer: (net, h) => inner.transfer(net, h) },
      { now: NOW });
    expect(r.addresses).toBe(sc.SG.orders.length + 1);
    const w = reads.find((x) => x.address === WALLET);
    expect(w).toBeDefined();
    expect(reads.some((x) => x.address === REMOVED)).toBe(false);
    const firstIssued = await withTenant({ userId: ops.userId, orgId: ops.orgId }, async (tx) => (await tx.select({ at: t.invoices.issuedAt }).from(t.invoices)
      .where(and(eq(t.invoices.orgId, ops.orgId), eq(t.invoices.entityId, sc.SG.entityId)))).map((i) => i.at.getTime()), { read: true });
    expect(w!.fromMs).toBe(Math.min(...firstIssued, Date.parse("2026-11-05T00:00:00Z")) - 86_400_000);
    const facts = await ownerDb().select({ tx: t.chainTransfers.txHash }).from(t.chainTransfers)
      .where(and(eq(t.chainTransfers.orgId, s.orgs.a), eq(t.chainTransfers.source, "chain_client")));
    expect(facts.map((f) => f.tx)).toContain(sc.hash(7_701));
    expect(facts.map((f) => f.tx)).not.toContain(sc.hash(7_801));
  });

  it("the engine leaves the wallet receipt for a person (unattributed), never matches it to an invoice", async () => {
    const input = await withTenant({ userId: ops.userId, orgId: ops.orgId }, (tx) => loadReconcileInput(tx, ops.orgId, sc.SG.entityId), { read: true });
    const out = reconcile(input);
    const ex = out.exceptions.find((e) => e.transfer?.txHash === sc.hash(7_701));
    expect(ex?.ruleId).toBe("M2.reference.unattributed");
    expect(out.records.some((r) => JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).includes(sc.hash(7_701)))).toBe(false);
  });
});
