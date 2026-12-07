/**
 * B4 against PostgreSQL 16: split payments' typed differences are stored (migration 0104 widens the differences
 * check) and each opens an exception with an owner. A proposal left waiting past ALLOCATION_OPEN_DAYS is reported
 * (allocation_open); confirmed parts beyond an invoice are an exception (over_allocated). Recorded chain only; every
 * value is fictional.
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
import { confirmAllocation, proposeAllocations } from "../../src/server/allocations";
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

const diffs = async (orderId: string) => (await ownerDb().select({ type: t.differences.type, ruleId: t.differences.ruleId }).from(t.differences)
  .where(and(eq(t.differences.orgId, s.orgs.a), eq(t.differences.orderId, orderId), sql`${t.differences.supersededAt} is null`))).map((d) => [d.type, d.ruleId]);
const openEx = async (orderId: string) => (await ownerDb().select({ id: t.reconExceptions.id, owner: t.reconExceptions.ownerRole }).from(t.reconExceptions)
  .where(and(eq(t.reconExceptions.orgId, s.orgs.a), eq(t.reconExceptions.orderId, orderId), sql`${t.reconExceptions.status} <> 'resolved'`))).map((e) => [e.id, e.owner]);

describe("B4: split payments' differences are stored, each with an exception", () => {
  let id = "";
  it("a split proposed and not confirmed for more than 3 days: allocation_open, owner Finance Controller", async () => {
    id = (await proposeAllocations(ops, E, { paymentKey: payment, parts: [{ orderId: B, amountBaseUnits: "1", amountMinor: "1" }], reason: "Part of this payment is for SG-1002 (fictional)" }, key())).body.ids[0];
    expect((await rerun()).body.status).toBe("no_change"); // fresh: not overdue yet
    // four days ago (the guard refuses any other edit, so it is switched off for this one fictional back-dating)
    await ownerDb().execute(sql`alter table payment_allocations disable trigger payment_allocations_guard`);
    await ownerDb().execute(sql`update payment_allocations set proposed_at = now() - interval '4 days' where id = ${id}::uuid`);
    await ownerDb().execute(sql`alter table payment_allocations enable trigger payment_allocations_guard`);
    expect((await rerun()).body.status).toBe("changed");
    expect(await diffs(B)).toContainEqual(["allocation_open", "M4.allocation.open"]);
    expect(await openEx(B)).toContainEqual([`EX-${B}-allocation_open`, "Finance Controller"]);
  });

  it("once confirmed beyond the invoice: over_allocated, an exception owned by Finance Controller; the waiting one is resolved", async () => {
    await confirmAllocation(approver, id, key());
    const [inv] = await ownerDb().select({ amount: t.invoices.amountMinor }).from(t.invoices).where(and(eq(t.invoices.orgId, s.orgs.a), eq(t.invoices.orderId, A)));
    const more = (await proposeAllocations(fin, E, { paymentKey: payment, parts: [{ orderId: A, amountBaseUnits: "1", amountMinor: (BigInt(inv.amount!) + 100n).toString() }], reason: "Too much on purpose (fictional)" }, key())).body.ids[0];
    await confirmAllocation(approver, more, key());
    expect((await rerun()).body.status).toBe("changed");
    const [m] = await ownerDb().select({ decision: t.matchRecords.decision, ruleId: t.matchRecords.ruleId }).from(t.matchRecords).where(and(eq(t.matchRecords.orgId, s.orgs.a), eq(t.matchRecords.orderId, A)));
    expect([m.decision, m.ruleId]).toEqual(["exception", "M4.allocation.over_allocated"]);
    expect(await diffs(A)).toContainEqual(["over_allocated", "M4.allocation.over_allocated"]);
    expect(await openEx(A)).toContainEqual([`EX-${A}-over_allocated`, "Finance Controller"]);
    expect((await openEx(B)).some(([x]) => x === `EX-${B}-allocation_open`)).toBe(false);
  });
});
