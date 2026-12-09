/**
 * A3 end to end against PostgreSQL: the provider names SG-1001's transaction, but on chain it paid an address that
 * matches SG-1001's deposit address only at both ends. The live read keeps that transfer as a fact (it was dropped
 * before, as "not to an issued address"), so the order is an address-poisoning exception with an owner, never
 * "nothing arrived" and never credited. Recorded client only; every value is fictional.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import type { TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { runReconciliation } from "../../src/server/merchant";
import { RecordingChainClient, recordingOf } from "../../src/lib/clearline/merchant/chain";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `a3-${++n}-${Date.now()}`;
const NOW = new Date("2026-11-21T00:00:00.000Z");

async function pipeline(c: TenantContext, fileType: "orders_invoices" | "provider_export", fileName: string, bytes: Uint8Array, mapping: Mapping) {
  const up = await createUpload(c, { entityId: sc.SG.entityId, fileType, fileName, bytes }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(c, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(c, up.upload.id, key());
}

let ops: TenantContext;
beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb());
  const fin = await liveCtx(s, "finance@live-a.example", "a");
  ops = await liveCtx(s, "ops@live-a.example", "a");
  await pipeline(fin, "orders_invoices", "orders.csv", sc.sgOrdersCsv(), sc.SG_ORDERS_MAPPING);
  await pipeline(ops, "provider_export", "export.csv", sc.sgExportCsv(), sc.SG_EXPORT_MAPPING);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("A3: a claimed payment that went to a look-alike address", () => {
  it("is stored as a fact and makes SG-1001 an address-poisoning exception (Treasury), never credited; the other orders are unaffected", async () => {
    const dep = sc.SG.orders[0].address;
    const poison = dep.slice(0, 6) + "Y".repeat(dep.length - 12) + dep.slice(-6);
    const seen = sc.observedTransfers(sc.SG).map((x) => ({ ...x, confirmations: 50, ...(x.to === dep ? { to: poison } : {}) }));
    expect(seen.filter((x) => x.to === poison)).toHaveLength(1);
    const res = await runReconciliation(ops, sc.SG.entityId, key(), { chain: new RecordingChainClient(recordingOf(seen), { now: NOW.toISOString(), host: "tron-a.example.invalid" }), now: NOW });
    expect(res.status).toBe(200);
    const [d] = await ownerDb().select().from(t.matchRecords).where(and(eq(t.matchRecords.orgId, s.orgs.a), eq(t.matchRecords.orderId, "SG-1001")));
    expect([d.decision, d.ruleId]).toEqual(["exception", "M2.reference.address_poisoning"]);
    const ex = await ownerDb().select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, s.orgs.a), eq(t.reconExceptions.orderId, "SG-1001")));
    expect(ex.map((e) => e.ownerRole)).toEqual(["Treasury"]);
    expect(ex[0].reason).toMatch(/only at both ends \(address poisoning suspected\)/);
    const others = await ownerDb().select().from(t.matchRecords).where(eq(t.matchRecords.orgId, s.orgs.a));
    expect(others.filter((o) => o.orderId !== "SG-1001").every((o) => !o.ruleId.includes("poisoning"))).toBe(true);
  }, 120_000);
});
