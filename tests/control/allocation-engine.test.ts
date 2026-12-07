/**
 * B2 against PostgreSQL 16: only CONFIRMED allocations reach the engine. A proposed split changes nothing; once an
 * Approver confirms it, the next run is not "no change" and the invoice's explanation names the allocation. The
 * suggestion for a payment is read-only. Recorded chain only; every value is fictional.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import type { TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { runReconciliation } from "../../src/server/merchant";
import { confirmAllocation, proposeAllocations, suggestionFor } from "../../src/server/allocations";
import { RecordingChainClient, recordingOf } from "../../src/lib/clearline/merchant/chain";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `b1-${++n}-${Date.now()}`;
const NOW = new Date("2026-11-21T00:00:00.000Z");
const E = sc.SG.entityId;

async function pipeline(c: TenantContext, fileType: "orders_invoices" | "provider_export", fileName: string, bytes: Uint8Array, mapping: Mapping) {
  const up = await createUpload(c, { entityId: E, fileType, fileName, bytes }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(c, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(c, up.upload.id, key());
}
const refused = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as { status?: number; code?: string; message: string }; } throw new Error("expected a refusal"); };

let ops: TenantContext, fin: TenantContext, approver: TenantContext, other: TenantContext;
let payment = "", units = 0n;
const [A, B] = ["SG-1001", "SG-1002"];
beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb());
  [ops, fin, approver, other] = await Promise.all([liveCtx(s, "ops@live-a.example", "a"), liveCtx(s, "finance@live-a.example", "a"), liveCtx(s, "approver@live-a.example", "a"), liveCtx(s, "finance@live-b.example", "b")]);
  await pipeline(fin, "orders_invoices", "orders.csv", sc.sgOrdersCsv(), sc.SG_ORDERS_MAPPING);
  await pipeline(ops, "provider_export", "export.csv", sc.sgExportCsv(), sc.SG_EXPORT_MAPPING);
  const seen = sc.observedTransfers(sc.SG).map((x) => ({ ...x, confirmations: 50 }));
  await runReconciliation(ops, E, key(), { chain: new RecordingChainClient(recordingOf(seen), { now: NOW.toISOString(), host: "tron-a.example.invalid" }), now: NOW });
  const [f] = await ownerDb().select().from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, s.orgs.a), eq(t.chainTransfers.source, "chain_client"))).limit(1);
  payment = `${f.network}|${f.txHash}|${f.logIndex}`;
  units = BigInt(f.amountBaseUnits);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

const history = async (orderId: string) => {
  const [m] = await ownerDb().select({ e: t.matchRecords.explanation }).from(t.matchRecords).where(and(eq(t.matchRecords.orgId, s.orgs.a), eq(t.matchRecords.orderId, orderId)));
  return (m.e as { history: { ruleId: string; outcome: string; detail: string }[] }).history;
};
const rerun = () => runReconciliation(ops, E, key(), { chain: new RecordingChainClient(recordingOf(sc.observedTransfers(sc.SG).map((x) => ({ ...x, confirmations: 50 }))), { now: NOW.toISOString(), host: "tron-a.example.invalid" }), now: NOW });

describe("B2: the engine sees only confirmed allocations", () => {
  let id = "";
  it("a suggestion is read-only, and Approvers (who confirm) cannot ask for one", async () => {
    const r = await suggestionFor(ops, E, payment);
    expect(r.paymentKey).toBe(payment);
    expect(["suggested", "none"]).toContain(r.suggestion.status);
    expect((await ownerDb().select().from(t.paymentAllocations)).length).toBe(0);
    expect((await refused(suggestionFor(approver, E, payment))).status).toBe(403);
    expect((await refused(suggestionFor(ops, E, `tron|${"ab".repeat(32)}|0`))).status).toBe(404);
  });

  it("a proposed split changes nothing: the next run is 'no change'", async () => {
    const r = await proposeAllocations(ops, E, { paymentKey: payment, parts: [{ orderId: B, amountBaseUnits: "1", amountMinor: "1" }], reason: "Part of this payment is for SG-1002 (fictional)" }, key());
    id = r.body.ids[0];
    expect((await rerun()).body.status).toBe("no_change");
    expect((await history(B)).some((h) => h.ruleId.startsWith("M4.allocation"))).toBe(false);
  });

  it("once confirmed, the run sees it, and the invoice's explanation names the payment and why it does not settle it", async () => {
    await confirmAllocation(approver, id, key());
    expect((await rerun()).body.status).toBe("changed");
    const h = (await history(B)).find((x) => x.ruleId === "M4.allocation.not_applied")!;
    expect(h.outcome).toBe("fail");
    expect(h.detail).toContain(payment);
    expect(h.detail).toContain("the confirmed parts settle");
  });
});
