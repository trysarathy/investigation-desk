/**
 * A4 against PostgreSQL: after a run whose chain reads all failed, the runs page's query lists the entity's payments
 * waiting for chain data with the reason in plain English; once the chain answers, nothing is waiting. Another
 * organisation sees none of it. Recorded clients only; every value is fictional.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { closeDatabase } from "../../src/server/db/client";
import type { TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { runReconciliation } from "../../src/server/merchant";
import { chainWaiting } from "../../src/server/job-queue";
import { RecordingChainClient, recordingOf, type VerifyChainClient } from "../../src/lib/clearline/merchant/chain";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `a4-${++n}-${Date.now()}`;
const NOW = new Date("2026-11-21T00:00:00.000Z");

async function pipeline(c: TenantContext, fileType: "orders_invoices" | "provider_export", fileName: string, bytes: Uint8Array, mapping: Mapping) {
  const up = await createUpload(c, { entityId: sc.SG.entityId, fileType, fileName, bytes }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(c, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(c, up.upload.id, key());
}
const down: VerifyChainClient = {
  mode: "recorded",
  incoming: async () => ({ status: "unavailable", reason: "recorded outage (HTTP 503)", evidence: [] }),
  transfer: async () => ({ status: "unavailable", reason: "recorded outage (HTTP 503)", evidence: [] }),
};

let ops: TenantContext, other: TenantContext;
beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb());
  const fin = await liveCtx(s, "finance@live-a.example", "a");
  [ops, other] = await Promise.all([liveCtx(s, "ops@live-a.example", "a"), liveCtx(s, "finance@live-b.example", "b")]);
  await pipeline(fin, "orders_invoices", "orders.csv", sc.sgOrdersCsv(), sc.SG_ORDERS_MAPPING);
  await pipeline(ops, "provider_export", "export.csv", sc.sgExportCsv(), sc.SG_EXPORT_MAPPING);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("A4: payments waiting for chain data, in plain English", () => {
  it("lists the waiting payments with a plain reason; the other organisation sees nothing", async () => {
    expect((await runReconciliation(ops, sc.SG.entityId, key(), { chain: down, now: NOW })).status).toBe(200);
    const w = await chainWaiting(ops);
    expect(w.map((x) => x.entityId)).toEqual([sc.SG.entityId]);
    expect(w[0].orderIds).toEqual(sc.SG.orders.map((o) => o.orderId).sort());
    expect(w[0].reasons).toEqual(["The chain data provider is not working right now. Clearline tries again on the next run."]);
    expect(await chainWaiting(other)).toEqual([]);
  });

  it("once the chain answers, nothing is waiting", async () => {
    const seen = sc.observedTransfers(sc.SG).map((x) => ({ ...x, confirmations: 50 }));
    expect((await runReconciliation(ops, sc.SG.entityId, key(), { chain: new RecordingChainClient(recordingOf(seen), { now: NOW.toISOString(), host: "tron-a.example.invalid" }), now: new Date(NOW.getTime() + 3_600_000) })).status).toBe(200);
    expect(await chainWaiting(ops)).toEqual([]);
  });
});
