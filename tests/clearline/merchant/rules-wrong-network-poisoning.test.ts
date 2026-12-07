/**
 * A3: wrong network and address poisoning, one test per rule (each name starts with [ruleId]), plus the finality and
 * decimals guards the plan asked to prove. Every address is fictional; the only real values are the public USDT
 * (TRON) and USDC (Ethereum) contracts.
 */
import { describe, expect, it } from "vitest";
import { USDC_ETHEREUM, type ChainTransfer, type ReconcileInput } from "@/lib/clearline/merchant";
import { case1 } from "@/lib/clearline/merchant/fixtures/case1";
import { looksAlike } from "@/lib/clearline/merchant/poisoning";
import { only, reconcile, recOf, verdict } from "./helpers";

const ORDER = "BK-24817";
const DEPOSIT = "TQx4cG" + "A".repeat(22) + "s7Vn9F";
const POISON = "TQx4cG" + "B".repeat(22) + "s7Vn9F";
const ETH_DEPOSIT = "0x" + "ab12cd" + "e".repeat(28) + "98f7a6";

/** case1's BK-24817 with a TRON-shaped fictional deposit address. */
function world(): ReconcileInput {
  const input = only(case1(), [ORDER]);
  const old = input.quotes.find((q) => q.orderId === ORDER)!.depositAddress;
  const swap = (a: string) => (a === old ? DEPOSIT : a);
  return {
    ...input,
    quotes: input.quotes.map((q) => ({ ...q, depositAddress: swap(q.depositAddress) })),
    paymentLinks: input.paymentLinks.map((l) => ({ ...l, depositAddress: swap(l.depositAddress) })),
    transfers: input.transfers.map((t) => ({ ...t, to: swap(t.to), from: swap(t.from) })),
  };
}
/** The same order issued on Ethereum (USDC), paid in full there. */
function ethWorld(): ReconcileInput {
  const input = world();
  return {
    ...input,
    quotes: input.quotes.map((q) => ({ ...q, depositAddress: ETH_DEPOSIT, network: "ethereum", token: { network: "ethereum", contract: USDC_ETHEREUM } })),
    transfers: input.transfers.map((t) => ({ ...t, network: "ethereum", tokenContract: USDC_ETHEREUM, to: ETH_DEPOSIT, from: "0x" + "1".repeat(40), confirmations: 64 })),
    providerRecords: input.providerRecords.map((r) => (r.transferRef ? { ...r, transferRef: { ...r.transferRef, network: "ethereum" } } : r)),
  };
}
const extra = (input: ReconcileInput, patch: Partial<ChainTransfer>): ReconcileInput => {
  const t = input.transfers[0];
  return { ...input, transfers: [...input.transfers, { ...t, txHash: "f".repeat(64), logIndex: 0, ...patch }] };
};

describe("A3 wrong network", () => {
  it("[M1.identity.wrong_network] USDC sent on Polygon to the address issued on Ethereum: never credited, a Treasury exception", () => {
    const input = ethWorld();
    expect(verdict(input, ORDER)[0]).not.toBe("exception"); // the baseline is paid on the right network
    const wrong = { ...input, transfers: input.transfers.map((t) => ({ ...t, network: "polygon" as const })), providerRecords: input.providerRecords.map((r) => ({ ...r, transferRef: undefined })) };
    const r = recOf(wrong, ORDER);
    expect([r.explanation.decision, r.explanation.decidingStep, r.explanation.ruleId, r.attention?.owner]).toEqual(["exception", 1, "M1.identity.wrong_network", "Treasury"]);
    expect(r.ledger.creditedMinor).toBe(0n);
    expect(r.attention?.reason).toMatch(/^Sent on polygon, but 0xab12…98f7a6 is the deposit address issued for .+ on ethereum/);
    expect(r.attention?.nextStep).toMatch(/Do not credit this payment/);
  });

  it("[M2.reference.wrong_network] the provider names a TRON transaction for a quote issued on Ethereum, and nothing arrived", () => {
    const input = ethWorld();
    const r = recOf({ ...input, transfers: [], providerRecords: input.providerRecords.map((x) => ({ ...x, transferRef: { ...x.transferRef!, network: "tron" } })) }, ORDER);
    expect([r.explanation.decision, r.explanation.decidingStep, r.explanation.ruleId, r.attention?.owner]).toEqual(["exception", 2, "M2.reference.wrong_network", "Payment Operations"]);
    expect(r.attention?.reason).toMatch(/on tron, but .+ was issued on ethereum\.$/);
  });
});

describe("A3 address poisoning", () => {
  it("[M1.identity.address_poisoning] a zero-value transfer to the deposit address is flagged and never touches the order", () => {
    const base = recOf(world(), ORDER);
    const out = reconcile(extra(world(), { amountBaseUnits: 0n, from: "TFake" + "9".repeat(29) }));
    const r = out.records.find((x) => x.orderId === ORDER)!;
    expect([r.explanation.decision, r.explanation.ruleId, r.ledger.creditedMinor]).toEqual([base.explanation.decision, base.explanation.ruleId, base.ledger.creditedMinor]);
    const f = out.transferFindings.find((x) => x.ruleId === "M1.identity.address_poisoning")!;
    expect([f.kind, f.step, f.orderId]).toEqual(["exception", 1, undefined]);
    expect(f.detail).toMatch(/^A zero-value transfer from TFake9…999999 to the deposit address TQx4cG…s7Vn9F/);
    expect(out.exceptions.find((e) => e.ruleId === "M1.identity.address_poisoning")?.owner).toBe("Treasury");
  });

  it("[M1.identity.address_poisoning] dust from a look-alike of the real sender is flagged; dust from anyone else is not", () => {
    const real = world().transfers[0].from;
    const mimic = real.slice(0, 6) + "Z".repeat(real.length - 12) + real.slice(-6);
    expect(looksAlike("tron", real, mimic)).toBe(true);
    const out = reconcile(extra(world(), { amountBaseUnits: 1n, from: mimic }));
    expect(out.transferFindings.find((x) => x.ruleId === "M1.identity.address_poisoning")?.detail).toMatch(/looks like the real sender .+ at both ends/);
    expect(out.records.find((x) => x.orderId === ORDER)!.explanation.ruleId).toBe(recOf(world(), ORDER).explanation.ruleId);
    const plain = reconcile(extra(world(), { amountBaseUnits: 1n, from: "TOther" + "7".repeat(28) }));
    expect(plain.transferFindings.some((x) => x.ruleId === "M1.identity.address_poisoning")).toBe(false);
  });

  it("[M2.reference.address_poisoning] the provider's transaction paid a look-alike of the deposit address: the order says so", () => {
    const input = world();
    const r = recOf({ ...input, transfers: input.transfers.map((t) => ({ ...t, to: POISON })) }, ORDER);
    expect([r.explanation.decision, r.explanation.decidingStep, r.explanation.ruleId, r.attention?.owner]).toEqual(["exception", 2, "M2.reference.address_poisoning", "Treasury"]);
    expect(r.attention?.reason).toMatch(/paid TQx4cG…s7Vn9F\. That matches this order's deposit address TQx4cG…s7Vn9F only at both ends/);
    expect(r.ledger.creditedMinor).toBe(0n);
  });

  it("an address is compared whole: the same address, or one of another length, is never a look-alike", () => {
    expect(looksAlike("tron", DEPOSIT, DEPOSIT)).toBe(false);
    expect(looksAlike("tron", DEPOSIT, DEPOSIT + "x")).toBe(false);
    expect(looksAlike("ethereum", ETH_DEPOSIT, ETH_DEPOSIT.toUpperCase().replace("0X", "0x"))).toBe(false); // EVM case is not a difference
    expect(looksAlike("tron", DEPOSIT, POISON)).toBe(true);
  });
});

describe("A3 guards that already existed, proved", () => {
  it("a transfer below the network's confirmations is never final and never matched", () => {
    const input = world();
    const r = recOf({ ...input, transfers: input.transfers.map((t) => ({ ...t, confirmations: 1 })) }, ORDER);
    expect([r.explanation.decision, r.explanation.ruleId]).toEqual(["suggested_for_review", "M1.finality.pending"]);
    expect(r.ledger.creditedMinor).toBe(0n);
  });

  it("decimals are per token: USDC on its real contract but with 18 decimals is not the configured token", () => {
    const input = ethWorld();
    const r = recOf({ ...input, transfers: input.transfers.map((t) => ({ ...t, decimals: 18 })) }, ORDER);
    expect([r.explanation.decision, r.explanation.decidingStep, r.explanation.ruleId]).toEqual(["exception", 1, "M1.identity.unknown_token"]);
  });
});
