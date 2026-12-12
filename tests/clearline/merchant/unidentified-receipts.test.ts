/**
 * B-05 (C16): a final transfer of a configured token to a known deposit address that no provider record claims is an
 * "unidentified receipt": one Treasury exception per transfer, never a match. Synthetic data only.
 */
import { describe, expect, it } from "vitest";
import type { ReconcileInput } from "@/lib/clearline/merchant";
import { case1 } from "@/lib/clearline/merchant/fixtures/case1";
import { USDT, depositAddress, quote, transfer, walletAddress } from "@/lib/clearline/merchant/fixtures/common";
import { only, reconcile, shuffleInput } from "./helpers";

const RULE = "M2.reference.unidentified_receipt";
const SENDER = walletAddress("tron", "FICT_UR_SENDER");
/** An address issued for a quote of an order with no invoice in this run (a known deposit address, no order record). */
const ORPHAN = depositAddress(USDT, "BK-FICT-UR");
const at = "2026-11-24T05:00:00.000Z";

function world(): ReconcileInput {
  const input = only(case1(), ["BK-24817"]); // paid normally: transfer, provider record, tied batch
  const orphanQuote = quote("BK-FICT-UR", USDT, "250.00", "1.3500", "2026-11-24T04:50:00.000Z");
  return {
    ...input,
    quotes: [...input.quotes, { ...orphanQuote, depositAddress: ORPHAN }],
    transfers: [
      ...input.transfers,
      transfer(USDT, "UR-FINAL", ORPHAN, SENDER, "250.00", at, 9_000_100), // final, configured token, nobody claims it
      transfer(USDT, "UR-PENDING", ORPHAN, SENDER, "75.00", at, 9_000_200, 3), // 3 of 19 confirmations: not final
      transfer(USDT, "UR-NOWHERE", walletAddress("tron", "FICT_NOT_ISSUED"), SENDER, "40.00", at, 9_000_300), // unknown address
      { ...transfer(USDT, "UR-FAKE", ORPHAN, SENDER, "60.00", at, 9_000_400), tokenContract: "T_FICTIONAL_UNLISTED_TOKEN" }, // not allow-listed
    ],
  };
}

describe(`[${RULE}] unidentified receipts`, () => {
  it("raises exactly one Treasury exception for the unclaimed final transfer, none for the others", () => {
    const r = reconcile(world());
    const ur = r.exceptions.filter((e) => e.ruleId === RULE);
    expect(ur).toHaveLength(1);
    expect(ur[0].owner).toBe("Treasury");
    expect(ur[0].transfer?.txHash).toBe("fict_tron_tx_UR-FINAL");
    expect(ur[0].orderId).toBeUndefined();
    expect(ur[0].reason).toContain("250.00 USDT");
    expect(ur[0].reason).toContain(ORPHAN);
    expect(ur[0].reason).toContain("no provider record claims it");
    expect(ur[0].nextStep).toMatch(/Ask the provider/);
    // the order paid normally is unaffected and nothing is matched or closed by the new rule
    const paid = r.records.find((x) => x.orderId === "BK-24817")!;
    const alone = reconcile(only(case1(), ["BK-24817"])).records[0];
    expect([paid.explanation.decision, paid.explanation.ruleId]).toEqual([alone.explanation.decision, alone.explanation.ruleId]);
    expect(paid.explanation.decision).not.toBe("exception");
    expect(r.records.map((x) => x.orderId)).toEqual(["BK-24817"]);
    // the other transfers keep their own handling
    const byTx = (tag: string) => r.exceptions.filter((e) => e.transfer?.txHash === `fict_tron_tx_${tag}`).map((e) => e.ruleId);
    expect(byTx("UR-PENDING")).toEqual([]);
    expect(byTx("UR-NOWHERE")).toEqual(["M2.reference.unattributed"]);
    expect(byTx("UR-FAKE")).not.toContain(RULE);
  });

  it("is deterministic and keyed by the transfer (a re-run or another arrival order gives the same exception id)", () => {
    const ids = (i: ReconcileInput) => reconcile(i).exceptions.filter((e) => e.ruleId === RULE).map((e) => e.id);
    const first = ids(world());
    expect(first).toEqual(["EX-UR-tron-fict_tron_tx_UR-FINAL-0"]);
    expect(ids(world())).toEqual(first);
    expect(ids(shuffleInput(world(), 7))).toEqual(first);
  });

  it("a provider record naming the transfer claims it: no unidentified receipt", () => {
    const input = world();
    const t = input.transfers.find((x) => x.txHash === "fict_tron_tx_UR-FINAL")!;
    const claimed = { ...input.providerRecords[0], providerPaymentId: "PAY-FICT-UR", ref: { quoteId: "Q-FICT-UR" }, transferRef: { network: t.network, txHash: t.txHash, logIndex: t.logIndex }, batchId: undefined };
    expect(reconcile({ ...input, providerRecords: [...input.providerRecords, claimed] }).exceptions.filter((e) => e.ruleId === RULE)).toEqual([]);
  });

  it("an extra unrecorded transfer to a paid order's own address is raised too (only that transfer)", () => {
    const input = only(case1(), ["BK-24817"]);
    const extra = transfer(USDT, "UR-EXTRA", depositAddress(USDT, "BK-24817"), SENDER, "10.00", "2026-11-24T02:05:00.000Z", 9_000_500);
    const r = reconcile({ ...input, transfers: [...input.transfers, extra] });
    expect(r.exceptions.filter((e) => e.ruleId === RULE).map((e) => [e.transfer?.txHash, e.owner])).toEqual([["fict_tron_tx_UR-EXTRA", "Treasury"]]);
  });
});
