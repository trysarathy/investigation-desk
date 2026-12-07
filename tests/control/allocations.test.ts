/**
 * B1 against PostgreSQL 16: split payments. One chain transfer Clearline read is split across two invoices of SG; the
 * maker-checker rule, "never more than the payment" and the allowed moves hold in the service AND in the database (a
 * direct write that skips the service is refused too); another organisation sees nothing. Recorded chain only; every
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
import { allocationsOf, confirmAllocation, proposeAllocations, releaseAllocation } from "../../src/server/allocations";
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
/** The database's own words for a refused write (Drizzle wraps them: the constraint and message are on `cause`). */
const dbError = async (p: Promise<unknown>) => { try { await p; } catch (e) { const c = (e as { cause?: { message?: string; constraint?: string } }).cause; return `${c?.constraint ?? ""} ${c?.message ?? ""}`; } return "no error"; };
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

describe("B1: one payment split across two invoices", () => {
  let ids: string[] = [];
  it("Payment Operations proposes the split; nothing is settled until another person confirms", async () => {
    const half = units / 2n;
    const r = await proposeAllocations(ops, E, { paymentKey: payment, parts: [{ orderId: A, amountBaseUnits: half.toString(), amountMinor: "50000" }, { orderId: B, amountBaseUnits: (units - half).toString(), amountMinor: "45000" }], reason: "The customer paid both invoices at once (fictional)" }, key());
    expect(r.status).toBe(201);
    ids = r.body.ids;
    const v = await allocationsOf(ops, E);
    expect(v.payments).toEqual([{ paymentKey: payment, amountBaseUnits: units, remainingBaseUnits: 0n }]);
    expect(v.invoices.map((i) => [i.orderId, i.settledMinor])).toEqual([[A, 0n], [B, 0n]]);
  });

  it("the proposer's role cannot confirm, an Approver can; the invoice's remaining balance follows", async () => {
    expect((await refused(confirmAllocation(ops, ids[0], key()))).status).toBe(403);
    expect((await confirmAllocation(approver, ids[0], key())).body.status).toBe("confirmed");
    const inv = (await allocationsOf(fin, E)).invoices.find((i) => i.orderId === A)!;
    expect(inv.settledMinor).toBe(50000n);
    expect(inv.remainingMinor).toBe(inv.amountMinor! - 50000n);
  });

  it("the payment is never allocated beyond its amount, even by a second request", async () => {
    const e = await refused(proposeAllocations(fin, E, { paymentKey: payment, parts: [{ orderId: "SG-1003", amountBaseUnits: "1", amountMinor: "1" }], reason: "One more base unit (fictional)" }, key()));
    expect([e.status, e.code]).toEqual([409, "ALLOCATION_EXCEEDS_PAYMENT"]);
  });

  it("in the database: nobody confirms their own allocation, and a row only moves forward", async () => {
    expect(await dbError(ownerDb().execute(sql`update payment_allocations set status = 'confirmed', confirmed_by = proposed_by, confirmed_at = now() where id = ${ids[1]}::uuid`))).toMatch(/payment_allocations_two_people_chk/);
    expect(await dbError(ownerDb().execute(sql`update payment_allocations set status = 'proposed', confirmed_by = null, confirmed_at = null where id = ${ids[0]}::uuid`))).toMatch(/ALLOCATION_IMMUTABLE/);
    expect(await dbError(ownerDb().execute(sql`delete from payment_allocations where id = ${ids[0]}::uuid`))).toMatch(/ALLOCATION_IMMUTABLE/);
  });

  it("a release frees the payment and is kept as history", async () => {
    await releaseAllocation(ops, ids[1], { reason: "Wrong invoice (fictional)" }, key());
    const v = await allocationsOf(ops, E);
    expect(v.payments[0].remainingBaseUnits).toBe(units - units / 2n);
    expect(v.allocations.map((a) => a.status).sort()).toEqual(["confirmed", "released"]);
  });

  it("another organisation sees none of it; a payment Clearline has not read on chain cannot be split", async () => {
    expect(await allocationsOf(other, E)).toEqual({ allocations: [], payments: [], invoices: [], units: {} }); // row-level security
    const e = await refused(proposeAllocations(ops, E, { paymentKey: `tron|${"ab".repeat(32)}|0`, parts: [{ orderId: A, amountBaseUnits: "1", amountMinor: "1" }], reason: "Not on chain (fictional)" }, key()));
    expect(e.status).toBe(404);
  });
});
