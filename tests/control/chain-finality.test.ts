/**
 * Ledger-grade part 2, end to end against PostgreSQL 16: finality per chain (TRON's solidified block through a
 * recorded checkpoint), two independent sources (agree → "chain-verified (2 sources)", disagree → chain data
 * conflicting, one → "chain-verified (1 source)", never two) in the database, the payment detail and the evidence
 * pack, and a REORG after finality: the fact goes back to not final, the payment reopens on the run, a CHAIN-REORG
 * exception (owner, reason, next step) stays open through reconciliation, and an audit entry names it. RLS: another
 * organisation sees none of it. Recorded clients only (never the network). Every value is fictional.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { closeOwner, ownerDb, resetAndSeed } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import * as sc from "./upload-scenarios";
import { closeDatabase } from "../../src/server/db/client";
import * as t from "../../src/server/db/schema";
import { withTenant, type TenantContext } from "../../src/server/tenant";
import { createUpload, decideUpload, setUploadMapping, validateUpload } from "../../src/server/uploads";
import { normaliseUpload } from "../../src/server/normalise";
import { verifyChainForEntity } from "../../src/server/chain-verify";
import { runReconciliation } from "../../src/server/merchant";
import { evidencePack, paymentContext } from "../../src/server/merchant-ui";
import { FallbackChainReader, ReadersChainClient, RecordingChainClient, type VerifyChainClient, fakeRuntime, readerOfClient, recordingOf } from "../../src/lib/clearline/merchant/chain";
import type { ChainTransfer } from "../../src/lib/clearline/merchant/types";
import type { Mapping } from "../../src/lib/clearline/mapping";

let s: LiveSeed;
let n = 0;
const key = () => `cf-key-${++n}-${Date.now()}`;
const NOW = new Date("2026-11-21T00:00:00.000Z");

async function pipeline(c: TenantContext, entityId: string, fileType: "orders_invoices" | "provider_export", fileName: string, bytes: Uint8Array, mapping: Mapping) {
  const up = await createUpload(c, { entityId, fileType, fileName, bytes }, key());
  await setUploadMapping(c, up.upload.id, { mapping }, key());
  const v = (await validateUpload(c, up.upload.id, key())).body;
  await decideUpload(c, up.upload.id, { decision: "confirm", reason: "Checked against the source (fictional)", contentSha256: v.contentSha256, rowsSha256: v.rowsSha256! }, key());
  await normaliseUpload(c, up.upload.id, key());
}
/** SG chain data: the four payments, 50 confirmations each. */
const chain = (tweak: (x: ChainTransfer[]) => ChainTransfer[] = (x) => x): ChainTransfer[] => {
  const seen = sc.observedTransfers(sc.SG);
  const o4 = sc.SG.orders[3];
  return tweak([...seen, { ...seen[0], txHash: sc.hash(o4.payment!.txIndex), to: o4.address, amountBaseUnits: 500_000_000n, block: 70_100, timestamp: o4.payment!.paidAt }].map((x) => ({ ...x, confirmations: 50 })));
};
const rec = (transfers: ChainTransfer[], host: string, checkpoints?: { tron: number }) => new RecordingChainClient(recordingOf(transfers), { now: NOW.toISOString(), host, ...(checkpoints ? { checkpoints } : {}) });
const two = (a: Pick<VerifyChainClient, "incoming" | "transfer">, b: Pick<VerifyChainClient, "incoming" | "transfer">) =>
  new ReadersChainClient({ tron: new FallbackChainReader({ primary: readerOfClient(a, "tron", "primary"), fallback: readerOfClient(b, "tron", "fallback"), runtime: fakeRuntime() }) });
const SG1_TX = sc.hash(1);
const facts = () => ownerDb().select().from(t.chainTransfers).where(and(eq(t.chainTransfers.orgId, s.orgs.a), eq(t.chainTransfers.source, "chain_client")));
const audits = (action: string) => ownerDb().select().from(t.auditEvents).where(and(eq(t.auditEvents.orgId, s.orgs.a), eq(t.auditEvents.action, action)));
const reorgExceptions = () => ownerDb().select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, s.orgs.a), like(t.reconExceptions.id, "CHAIN-REORG-%")));
const decision = async (orderId: string) => (await ownerDb().select().from(t.matchRecords).where(and(eq(t.matchRecords.orgId, s.orgs.a), eq(t.matchRecords.orderId, orderId))))[0];
let clock = NOW.getTime();
const run = (client: VerifyChainClient) => runReconciliation(ops, sc.SG.entityId, key(), { chain: client, now: new Date((clock += 3_600_000)) });

let ops: TenantContext, fin: TenantContext, other: TenantContext;
beforeAll(async () => {
  useTestStorage(true);
  await resetAndSeed();
  s = await seedLiveMerchants(ownerDb());
  [ops, fin, other] = await Promise.all([liveCtx(s, "ops@live-a.example", "a"), liveCtx(s, "finance@live-a.example", "a"), liveCtx(s, "finance@live-b.example", "b")]);
  await pipeline(fin, sc.SG.entityId, "orders_invoices", "orders.csv", sc.sgOrdersCsv(), sc.SG_ORDERS_MAPPING);
  await pipeline(ops, sc.SG.entityId, "provider_export", "export.csv", sc.sgExportCsv(), sc.SG_EXPORT_MAPPING);
});
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("finality per chain (TRON: the solidified block)", () => {
  it("50 confirmations but the recorded solidified block is below the transfers → confirmed (50), not final; payments stay open awaiting finality", async () => {
    const res = await run(rec(chain(), "tron-a.example.invalid", { tron: 1 }));
    expect(res.status).toBe(200);
    const f = await facts();
    expect(f.length).toBe(4);
    expect(f.every((x) => !x.finalised && x.confirmations === 50 && x.finalityRule === null)).toBe(true);
    expect((await decision("SG-1001")).ruleId).toBe("M1.finality.pending");
    const ctx = await paymentContext(ops, "SG-1001");
    const row = ctx.chainRows.find((r) => r.source === "chain_client")!;
    expect([row.finality, row.finalityState, row.verification]).toEqual(["Confirmed (50)", "confirmed", "awaiting finality, not chain-verified yet"]);
    expect(row.rule).toBe("awaiting finality: final once TRON has solidified the block (and at least 19 confirmations)");
  });

  it("the solidified block reaches them → final, rule 'solidified'; one source → chain-verified (1 source), never two", async () => {
    await run(rec(chain(), "tron-a.example.invalid", { tron: 10_000_000 }));
    const f = await facts();
    expect(f.every((x) => x.finalised && x.finalityRule === "solidified" && x.sourceCount === 1 && x.secondEvidenceHost === null)).toBe(true);
    expect((await decision("SG-1001")).ruleId).toBe("M3.batch.unknown_batch"); // past identity and finality: a settlement question now
    const row = (await paymentContext(ops, "SG-1001")).chainRows.find((r) => r.source === "chain_client")!;
    expect([row.finality, row.verification, row.sourceCount, row.sourceHosts]).toEqual(["Final", "chain-verified (1 source)", 1, ["tron-a.example.invalid"]]);
    const csv = String((await evidencePack(fin, { kind: "payment", orderId: "SG-1001" }, "csv")).body);
    const line = csv.split("\n").find((l) => l.startsWith("chain_proof") && l.includes("chain_client"))!;
    expect(line).toContain("Final (final by solidified block); chain-verified (1 source) [tron-a.example.invalid]");
    expect(csv).not.toContain("2 sources");
    const json = JSON.parse(String((await evidencePack(fin, { kind: "payment", orderId: "SG-1001" }, "json")).body));
    expect(json.chainProof.find((c: { source: string }) => c.source === "chain_client")).toMatchObject({ verification: "chain-verified (1 source)", sourceCount: 1, finality: "Final" });
  });
});

describe("two independent sources", () => {
  it("both agree on tx hash, token contract, amount, from, to and block → chain-verified (2 sources); both hosts stored, never a key", async () => {
    const res = await verifyChainForEntity(ops, sc.SG.entityId, two(rec(chain(), "tron-a.example.invalid"), rec(chain(), "tron-b.example.invalid")), { now: new Date((clock += 3_600_000)) });
    expect(res).toMatchObject({ final: 4, conflicting: 0, reorgs: 0 });
    const f = await facts();
    expect(f.map((x) => [x.sourceCount, x.evidenceHost, x.secondEvidenceHost, x.secondEvidenceSource])).toEqual(Array(4).fill([2, "tron-a.example.invalid", "tron-b.example.invalid", "recording"]));
    const reads = await ownerDb().select().from(t.chainReads).where(and(eq(t.chainReads.orgId, s.orgs.a), eq(t.chainReads.secondHost, "tron-b.example.invalid")));
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((r) => r.sourceCount === 2 && r.host === "tron-a.example.invalid")).toBe(true);
    await run(two(rec(chain(), "tron-a.example.invalid"), rec(chain(), "tron-b.example.invalid")));
    const row = (await paymentContext(ops, "SG-1001")).chainRows.find((r) => r.source === "chain_client")!;
    expect([row.verification, row.sourceHosts]).toEqual(["chain-verified (2 sources)", ["tron-a.example.invalid", "tron-b.example.invalid"]]);
    const csv = String((await evidencePack(fin, { kind: "payment", orderId: "SG-1001" }, "csv")).body);
    expect(csv).toContain("chain-verified (2 sources) [tron-a.example.invalid, tron-b.example.invalid]");
  });

  it("they disagree on SG-1001's recipient-side amount → chain data conflicting: never chain-verified, a typed exception with an owner; the rest unaffected", async () => {
    const b = rec(chain((x) => x.map((c) => (c.txHash === SG1_TX ? { ...c, amountBaseUnits: c.amountBaseUnits + 1n } : c))), "tron-b.example.invalid");
    await run(two(rec(chain(), "tron-a.example.invalid"), b));
    const f1 = (await facts()).find((x) => x.txHash === SG1_TX)!;
    expect([f1.finalised, f1.amountBaseUnits]).toEqual([false, "1000000000"]);
    expect((await decision("SG-1001")).ruleId).toBe("M1.chain.conflicting");
    const ex = await ownerDb().select().from(t.reconExceptions).where(and(eq(t.reconExceptions.orgId, s.orgs.a), eq(t.reconExceptions.orderId, "SG-1001"), eq(t.reconExceptions.status, "open")));
    expect(ex.some((e) => e.ownerRole === "Payment Operations" && e.reason.startsWith("Chain data conflicting") && e.nextStep.length > 20)).toBe(true);
    expect((await paymentContext(ops, "SG-1001")).chainRows.find((r) => r.source === "chain_client")!.verification).toBe("awaiting finality, not chain-verified yet");
    expect((await decision("SG-1002")).ruleId).toBe("M3.batch.unknown_batch");
    expect(await reorgExceptions()).toEqual([]); // a disagreement is not a reorg
    await run(two(rec(chain(), "tron-a.example.invalid"), rec(chain(), "tron-b.example.invalid"))); // they agree again
    expect((await decision("SG-1001")).ruleId).toBe("M3.batch.unknown_batch");
  });
});

describe("reorg after finality", () => {
  it("SG-1001's final transaction vanishes → not final, the payment reopens, a CHAIN-REORG exception (owner, reason, next step) stays open through the run, audited", async () => {
    const before = (await audits("merchant_chain_reorg_detected")).length;
    const base = rec(chain(), "tron-a.example.invalid");
    const gone: VerifyChainClient = {
      mode: "recorded",
      // the listing no longer returns it, and a read by hash finds no such transaction
      incoming: async (network, address, f, to) => {
        const o = await base.incoming(network, address, f, to);
        return o.status === "ok" ? { ...o, transfers: o.transfers.filter((x) => x.txHash !== SG1_TX) } : o;
      },
      transfer: async (network, h) => (h === SG1_TX ? { status: "not_found", reason: "the chain has no such transaction", evidence: [] } : base.transfer(network, h)),
    };
    expect((await decision("SG-1001")).ruleId).toBe("M3.batch.unknown_batch");
    await run(gone);
    const f1 = (await facts()).find((x) => x.txHash === SG1_TX)!;
    expect(f1.finalised).toBe(false);
    expect((await decision("SG-1001")).ruleId).toBe("M1.finality.pending"); // reopened: awaiting finality, never matched
    const ex = await reorgExceptions();
    expect(ex).toHaveLength(1);
    expect(ex[0]).toMatchObject({ orderId: "SG-1001", entityId: sc.SG.entityId, ownerRole: "Payment Operations", status: "open" });
    expect(ex[0].reason).toMatch(/^Chain reorganisation: the TRON transfer in transaction [0-9a-f]{12}… \(log \d+\) was final, but the chain no longer has the transaction\. Payment SG-1001 is no longer chain-verified/);
    expect(ex[0].nextStep).toMatch(/block explorer/);
    for (const a of sc.SG.orders.map((o) => o.address)) expect(ex[0].reason).not.toContain(a); // never an address
    const a = await audits("merchant_chain_reorg_detected");
    expect(a.length).toBe(before + 1);
    expect(a.at(-1)).toMatchObject({ entityType: "recon_exception", entityId: ex[0].id });
    expect(a.at(-1)!.summary).not.toContain(SG1_TX);
    expect((await audits("merchant_chain_final_reverted")).length).toBeGreaterThan(0);
    // the same state read again opens nothing new, and the run does not close the exception
    await run(gone);
    expect((await reorgExceptions()).map((e) => [e.id, e.status])).toEqual([[ex[0].id, "open"]]);
    expect((await audits("merchant_chain_reorg_detected")).length).toBe(before + 1);
    // shown on the payment's timeline
    const ctx = await paymentContext(ops, "SG-1001");
    expect(ctx.timeline.some((x) => x.kind === "exception" && x.title.includes(ex[0].id))).toBe(true);
  });

  it("a final fact re-read in a different block (same transaction) is a reorg event too; the payment waits for finality again", async () => {
    // SG-1002 is final now; its transaction reappears one block later
    const tx2 = sc.hash(2);
    const moved = rec(chain((x) => x.map((c) => (c.txHash === tx2 ? { ...c, block: c.block + 1 } : c))), "tron-a.example.invalid");
    await run(moved);
    const ex = (await reorgExceptions()).filter((e) => e.orderId === "SG-1002");
    expect(ex).toHaveLength(1);
    expect(ex[0].reason).toMatch(/was final, but it moved from block \d+ to block \d+/);
    expect((await decision("SG-1002")).ruleId).toBe("M1.finality.pending");
  });
});

describe("RLS", () => {
  it("another organisation reads none of org A's chain facts, reads or reorg exceptions (the new columns included)", async () => {
    const seen = await withTenant({ userId: other.userId, orgId: other.orgId }, async (tx) => ({
      facts: await tx.select({ n: t.chainTransfers.sourceCount, h: t.chainTransfers.secondEvidenceHost }).from(t.chainTransfers).where(eq(t.chainTransfers.orgId, s.orgs.a)),
      reads: await tx.select({ h: t.chainReads.secondHost }).from(t.chainReads).where(eq(t.chainReads.orgId, s.orgs.a)),
      ex: await tx.select().from(t.reconExceptions).where(like(t.reconExceptions.id, "CHAIN-REORG-%")),
    }), { read: true });
    expect(seen).toEqual({ facts: [], reads: [], ex: [] });
    // and cannot write one into org A
    await expect(withTenant({ userId: other.userId, orgId: other.orgId }, (tx) => tx.update(t.chainTransfers).set({ sourceCount: 2 }).where(eq(t.chainTransfers.orgId, s.orgs.a)).returning({ h: t.chainTransfers.txHash })))
      .resolves.toEqual([]);
    expect((await facts()).some((x) => x.txHash === SG1_TX && x.sourceCount === 2)).toBe(false);
  });

  it("the database refuses a second source without a source count of 2, and an unknown finality rule", async () => {
    const [f] = await facts();
    const refused = async (p: Promise<unknown>) => { try { await p; return "accepted"; } catch (e) { return String((e as { cause?: { message?: string } }).cause?.message ?? (e as Error).message); } };
    const where = and(eq(t.chainTransfers.orgId, s.orgs.a), eq(t.chainTransfers.txHash, f.txHash), eq(t.chainTransfers.source, "chain_client"));
    expect(await refused(ownerDb().update(t.chainTransfers).set({ sourceCount: 1, secondEvidenceHost: "x.example.invalid", secondEvidenceSource: "recording" }).where(where))).toMatch(/chain_transfers_second_source_chk/);
    expect(await refused(ownerDb().update(t.chainTransfers).set({ finalityRule: "vibes" }).where(where))).toMatch(/chain_transfers_finality_rule_chk/);
  });
});
