/**
 * v3 Step 2 (docs/DECISIONS.md B6): issuer freeze checks, end to end against PostgreSQL 16. The verify step asks the
 * (recorded) chain client whether each address that sent or received a covered token is on the issuer's freeze list,
 * stores the answer as a sealed chain read (purpose 'issuer_freeze'), and the next reconciliation holds a payment
 * whose address is frozen or could not be checked. A freeze check is never an outage ("chain data unavailable").
 * Every value is fictional.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { accountFields, liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { withTenant, type TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { verifyChainForEntity } from "../../src/server/chain-verify";
import { loadReconcileInput } from "../../src/server/merchant-store";
import { reconcile } from "../../src/lib/clearline/merchant";
import { RecordingChainClient, recordingOf, type RecordedFreeze } from "../../src/lib/clearline/merchant/chain";
import type { FileType, Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `if-key-${++n}-${Date.now()}`;
const T0 = Date.parse("2026-11-21T00:00:00.000Z");
const at = (h: number) => new Date(T0 + h * 3_600_000);

/** upload → map → validate → confirm (by `confirmer`: a bank statement needs a second person) → normalise. */
async function pipeline(c: TenantContext, confirmer: TenantContext, fileType: FileType, fileName: string, bytes: Uint8Array, mapping: Mapping) {
  const entityId = sc.SG.entityId;
  const up = await createUpload(c, { entityId, fileType, fileName, bytes, ...(await accountFields(c, entityId, fileType)) }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(confirmer, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(confirmer, up.upload.id, key());
}
const run = async (c: TenantContext) => {
  const input = await withTenant({ userId: c.userId, orgId: c.orgId }, (tx) => loadReconcileInput(tx, c.orgId, sc.SG.entityId), { read: true });
  const out = reconcile(input);
  return { input, records: Object.fromEntries(out.records.map((r) => [r.orderId, r])) };
};
const seen = () => sc.observedTransfers(sc.SG);
const client = (h: number, freezes?: RecordedFreeze[]) => new RecordingChainClient(recordingOf(seen()), { now: at(h).toISOString(), ...(freezes ? { freezes } : {}) });
const freezeRows = (c: TenantContext) => withTenant({ userId: c.userId, orgId: c.orgId }, (tx) => tx.select().from(t.chainReads)
  .where(and(eq(t.chainReads.orgId, c.orgId), eq(t.chainReads.entityId, sc.SG.entityId), eq(t.chainReads.purpose, "issuer_freeze"))), { read: true });

let ops: TenantContext;
beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb());
  const [fin, approver] = await Promise.all([liveCtx(s, "finance@live-a.example", "a"), liveCtx(s, "approver@live-a.example", "a")]);
  ops = await liveCtx(s, "ops@live-a.example", "a");
  // the SG month with its settlement and bank files, so SG-1001 can match (as in normalise-e2e)
  await pipeline(fin, fin, "orders_invoices", "orders.csv", sc.sgOrdersCsv(), sc.SG_ORDERS_MAPPING);
  await pipeline(ops, ops, "provider_export", "export.csv", sc.sgExportCsv(), sc.SG_EXPORT_MAPPING);
  await pipeline(fin, fin, "settlement_report", "payouts.csv", sc.sgSettlementCsv(), sc.SG_SETTLEMENT_MAPPING);
  await pipeline(fin, approver, "bank_statement", "statement.csv", sc.sgBankCsv(), sc.SG_BANK_MAPPING);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("issuer freeze checks (stored, then fed to the engine)", () => {
  const first = () => seen()[0];
  const orderOf = (address: string) => sc.SG.orders.find((o) => o.address === address)!.orderId;
  const freezeSteps = (r: { explanation: { history: { ruleId: string }[] } }) => r.explanation.history.map((h) => h.ruleId).filter((id) => id.startsWith("M1.identity.issuer_"));
  const decisionsOf = (records: Record<string, { explanation: { decision: string } }>) => Object.fromEntries(Object.entries(records).map(([k, r]) => [k, r.explanation.decision]));
  // the decision each payment gets without any freeze check
  let base: Record<string, string> = {};

  it("a client with no freeze reader stores no freeze reads and the engine gets no freeze facts", async () => {
    await verifyChainForEntity(ops, sc.SG.entityId, client(0), { now: at(0) });
    expect(await freezeRows(ops)).toHaveLength(0);
    const { input, records } = await run(ops);
    expect(input.issuerFreezes).toBeUndefined();
    base = decisionsOf(records);
    expect(base[orderOf(first().to)]).toBe("matched");
    expect(Object.values(records).every((r) => freezeSteps(r).length === 0)).toBe(true);
  });

  it("not frozen: one read per (token, address), sealed, status ok; nothing changes and nothing is an outage", async () => {
    await verifyChainForEntity(ops, sc.SG.entityId, client(1, []), { now: at(1) });
    const rows = await freezeRows(ops);
    const addrs = new Set(seen().flatMap((x) => [x.to, x.from]));
    expect(rows).toHaveLength(addrs.size);
    expect(rows.every((r) => r.status === "ok" && r.freezeStatus === "not_frozen" && r.tokenContract === first().tokenContract)).toBe(true);
    const { input, records } = await run(ops);
    expect(input.issuerFreezes).toHaveLength(addrs.size);
    expect(input.issuerFreezes!.every((f) => f.status === "not_frozen")).toBe(true);
    expect(input.chainUnavailable ?? []).toEqual([]);
    expect(decisionsOf(records)).toEqual(base);
    expect(Object.values(records).every((r) => freezeSteps(r).length === 0)).toBe(true);
  });

  it("frozen deposit address: the payment becomes an exception (Treasury), never matched", async () => {
    await verifyChainForEntity(ops, sc.SG.entityId, client(2, [{ network: first().network, tokenContract: first().tokenContract, address: first().to, status: "frozen" }]), { now: at(2) });
    const { records } = await run(ops);
    const r = records[orderOf(first().to)];
    expect(r.explanation.decision).toBe("exception");
    expect(r.explanation.ruleId).toBe("M1.identity.issuer_frozen_deposit");
    expect(r.attention?.owner).toBe("Treasury");
    // only that payment changes
    expect(decisionsOf(records)).toEqual({ ...base, [orderOf(first().to)]: "exception" });
  });

  it("a payment that is already an exception for another reason keeps its reason, and the freeze is still on its record", async () => {
    const other = sc.SG.orders.find((o) => base[o.orderId] === "exception" && seen().some((x) => x.to === o.address))!;
    const x = seen().find((y) => y.to === other.address)!;
    await verifyChainForEntity(ops, sc.SG.entityId, client(2.5, [{ network: x.network, tokenContract: x.tokenContract, address: x.to, status: "frozen" }]), { now: at(2.5) });
    const { records } = await run(ops);
    expect(records[other.orderId].explanation.decision).toBe("exception");
    expect(records[other.orderId].explanation.ruleId).not.toBe("M1.identity.issuer_frozen_deposit");
    expect(freezeSteps(records[other.orderId])).toEqual(["M1.identity.issuer_frozen_deposit"]);
  });

  it("a failed check is stored as unavailable with no freeze status, and the payment is held for review (not 'not frozen')", async () => {
    await verifyChainForEntity(ops, sc.SG.entityId, client(3, [{ network: first().network, tokenContract: first().tokenContract, address: first().to, status: "unknown" }]), { now: at(3) });
    const latest = (await freezeRows(ops)).filter((r) => r.at.getTime() === at(3).getTime() && r.status === "unavailable");
    expect(latest).toHaveLength(1);
    expect(latest[0].freezeStatus).toBeNull();
    const { input, records } = await run(ops);
    expect(input.chainUnavailable ?? []).toEqual([]);
    const r = records[orderOf(first().to)];
    expect(r.explanation.decision).toBe("suggested_for_review");
    expect(r.explanation.ruleId).toBe("M1.identity.issuer_freeze_unknown");
  });

  it("the latest check wins: a later 'not frozen' answer releases the hold", async () => {
    await verifyChainForEntity(ops, sc.SG.entityId, client(4, []), { now: at(4) });
    const { records } = await run(ops);
    expect(decisionsOf(records)).toEqual(base);
    expect(Object.values(records).every((r) => freezeSteps(r).length === 0)).toBe(true);
  });

  it("the database refuses a freeze read without a token contract, or a failed read that claims an answer", async () => {
    const base = { orgId: ops.orgId, entityId: sc.SG.entityId, network: "tron", address: "sealed-test", txHash: null, source: "recorded", transfers: 0, at: at(5), purpose: "issuer_freeze" };
    await expect(ownerDb().insert(t.chainReads).values({ ...base, status: "ok", freezeStatus: "frozen", tokenContract: null })).rejects.toThrow();
    await expect(ownerDb().insert(t.chainReads).values({ ...base, status: "unavailable", freezeStatus: "not_frozen", tokenContract: first().tokenContract })).rejects.toThrow();
    await expect(ownerDb().insert(t.chainReads).values({ ...base, purpose: "transfers", status: "ok", freezeStatus: "frozen", tokenContract: null })).rejects.toThrow();
  });
});
