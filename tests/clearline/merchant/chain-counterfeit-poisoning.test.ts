/**
 * Ledger-grade part 2: explicit tests of the two protections the finality work must keep.
 * - Counterfeit token: a token with the RIGHT symbol but the WRONG contract is never accepted (identity is the
 *   (network, contract) pair; a symbol never identifies a token), at the reader and in the engine.
 * - Address poisoning: a look-alike address with the same first and last characters as a deposit address is never
 *   matched to the order (an address is compared whole, never by its visible ends), at the reader and in the engine.
 * All addresses are fictional; the only real values are the public USDT (TRON) and USDC (Ethereum) contracts.
 */
import { describe, expect, it } from "vitest";
import { USDC_ETHEREUM, USDT_TRON, type ChainTransfer, type ReconcileInput } from "@/lib/clearline/merchant";
import { RecordingChainClient, recordingOf } from "@/lib/clearline/merchant/chain";
import { case1 } from "@/lib/clearline/merchant/fixtures/case1";
import { only, reconcile, recOf, verdict } from "./helpers";
import { guardRealFetch, scenario, tronReader, txOf } from "./chain-helpers";

guardRealFetch();

const ORDER = "BK-24817";
/** Fictional TRON-shaped addresses (34 characters): the same first 6 and last 6, a different middle. */
const DEPOSIT = "TQx4cG" + "A".repeat(22) + "s7Vn9F";
const POISON = "TQx4cG" + "B".repeat(22) + "s7Vn9F";
/** A fictional TRON-shaped contract that claims to be USDT. */
const FAKE_USDT = "TR7NHq" + "C".repeat(22) + "gjLj6t";

/** case1's BK-24817 with its deposit address replaced by a TRON-shaped fictional one. */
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
const patchTransfers = (input: ReconcileInput, patch: Partial<ChainTransfer>): ReconcileInput => ({ ...input, transfers: input.transfers.map((t) => ({ ...t, ...patch })) });

describe("counterfeit token: right symbol, wrong contract → never accepted", () => {
  it("the baseline matches on the real USDT contract (so the cases below fail only on identity)", () => {
    const [decision] = verdict(world(), ORDER);
    expect(decision).not.toBe("exception");
    expect(world().transfers.every((t) => t.tokenContract === USDT_TRON)).toBe(true);
  });

  it("engine: a transfer claiming 'USDT' from another contract is an exception (M1.identity.lookalike_token), never matched or credited", () => {
    const r = recOf(patchTransfers(world(), { tokenContract: FAKE_USDT, claimedSymbol: "USDT" }), ORDER);
    expect([r.explanation.decision, r.explanation.decidingStep, r.explanation.ruleId, r.attention?.owner]).toEqual(["exception", 1, "M1.identity.lookalike_token", "Treasury"]);
    expect(r.ledger.creditedMinor).toBe(0n);
    expect(r.attention?.nextStep).toMatch(/Do not credit this transfer/);
  });

  it("engine: a contract claiming 'USDC' that looks like the real one at both ends (same amount and decimals) is refused too", () => {
    const fakeUsdc = "0x" + USDC_ETHEREUM.slice(2, 8).toLowerCase() + "0".repeat(28) + USDC_ETHEREUM.slice(-6).toLowerCase();
    const input = patchTransfers(world(), { tokenContract: fakeUsdc, claimedSymbol: "USDC" });
    // identity is (network, contract), never the symbol or the visible ends of the contract
    expect(verdict(input, ORDER)).toEqual(["exception", 1, "M1.identity.lookalike_token"]);
  });

  it("reader (recorded chain): a 'USDT' transfer from another contract is a look-alike FACT, never a transfer fact", async () => {
    const t = world().transfers[0];
    const client = new RecordingChainClient(recordingOf([{ ...t, tokenContract: FAKE_USDT, claimedSymbol: "USDT" }]), { now: "2026-11-30T00:00:00.000Z" });
    const o = await client.incoming("tron", DEPOSIT, 0, Date.parse("2026-11-30T00:00:00.000Z"));
    if (o.status !== "ok") throw new Error(o.status);
    expect(o.transfers).toEqual([]);
    expect(o.nonMatching.map((n) => [n.contract, n.claimedSymbol])).toEqual([[FAKE_USDT, "USDT"]]);
  });

  it("reader (TronGrid recording): a look-alike contract's Transfer log is reported as a fact only", async () => {
    const { reader } = tronReader("lookalike_contract");
    const o = await reader.getTransfer(txOf("tron", "lookalike_contract"));
    if (o.status !== "ok") throw new Error(o.status);
    expect(o.transfers.every((x) => x.tokenContract === USDT_TRON)).toBe(true);
    expect(o.nonMatching.length).toBeGreaterThan(0);
    expect(o.nonMatching.every((n) => n.contract !== USDT_TRON)).toBe(true);
    expect(scenario("tron", "lookalike_contract").description.length).toBeGreaterThan(0);
  });
});

describe("address poisoning: same first and last characters, different address → never matched", () => {
  it("the poisoned address really does look the same at both ends", () => {
    expect([POISON.slice(0, 6), POISON.slice(-6), POISON.length]).toEqual([DEPOSIT.slice(0, 6), DEPOSIT.slice(-6), DEPOSIT.length]);
    expect(POISON).not.toBe(DEPOSIT);
  });

  it("engine: the payment sent to the look-alike is not tied to the order (nothing received from it); the transfer is flagged as address poisoning (A3)", () => {
    const input = patchTransfers(world(), { to: POISON });
    const out = reconcile(input);
    const r = out.records.find((x) => x.orderId === ORDER)!;
    expect(r.explanation.decision).not.toBe("matched");
    expect(r.explanation.decision).not.toBe("matched_with_difference");
    expect(r.chain.transfers).toEqual([]);
    expect(r.ledger.creditedMinor).toBe(0n);
    // A3: named for what it is (it was "unattributed" before), with the look-alike shown the way a wallet shows it
    const f = out.transferFindings.find((x) => x.ruleId === "M1.identity.address_poisoning" && x.orderId === undefined)!;
    expect(f.detail).toContain("TQx4cG…s7Vn9F");
    expect(f.detail).toMatch(/only at both ends/);
  });

  it("engine: on Ethereum the comparison is the whole address too (case is ignored, the middle is not)", () => {
    const dep = "0x" + "ab12cd" + "e".repeat(28) + "98f7a6";
    const poison = "0x" + "ab12cd" + "0".repeat(28) + "98f7a6";
    const input = world();
    const eth: ReconcileInput = {
      ...input,
      quotes: input.quotes.map((q) => ({ ...q, depositAddress: dep, network: "ethereum", token: { network: "ethereum", contract: USDC_ETHEREUM } })),
      transfers: input.transfers.map((t) => ({ ...t, network: "ethereum", tokenContract: USDC_ETHEREUM, to: poison, from: "0x" + "1".repeat(40), confirmations: 64 })),
    };
    const r = recOf(eth, ORDER);
    expect(r.chain.transfers).toEqual([]);
    expect(["matched", "matched_with_difference"]).not.toContain(r.explanation.decision);
  });

  it("reader (recorded chain): a listing of the deposit address never returns the transfer to its look-alike", async () => {
    const t = world().transfers[0];
    const client = new RecordingChainClient(recordingOf([{ ...t, to: POISON }]), { now: "2026-11-30T00:00:00.000Z" });
    const o = await client.incoming("tron", DEPOSIT, 0, Date.parse("2026-11-30T00:00:00.000Z"));
    if (o.status !== "ok") throw new Error(o.status);
    expect([o.transfers.length, o.nonMatching.length]).toEqual([0, 0]);
  });
});
