/**
 * v3 Step 7 (WOW 3): every payment's legs map onto the five-node clear line, the same model in the payments table
 * (MiniRail) and on the payment page (EvidenceRail). A provider record is a claim until the chain backs it.
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { railModel } from "../src/components/ui/rail";
import { EvidenceRail, MiniRail } from "../src/components/ui/EvidenceRail";
import { chainPill, contractCheck, railFromLegs, SETTLEMENT_NOT_TRACKED } from "../src/lib/payments/rail";
import { hashPillModel } from "../src/components/ui/safety";
import { USDT_ETHEREUM, USDT_TRON } from "../src/lib/clearline/merchant/config";
import type { ChainTransferRecord, InstructionRecord, Leg, LegName } from "../src/lib/payments/types";

const linked: Leg = { state: "linked", links: [{ recordId: "r1", basis: "instruction_id", detail: "same ID" }] };
const legs = (over: Partial<Record<LegName, Leg>> = {}): Record<LegName, Leg> => ({
  instruction: linked, chain: linked, provider: linked, bank: linked, ledger: linked, ...over,
});
const states = (l: Record<LegName, Leg>) => railFromLegs(l).map((n) => n.state);

describe("railFromLegs", () => {
  it("fully linked: everything proven except settlement, which says it is not tracked yet", () => {
    const r = railFromLegs(legs());
    expect(r.map((n) => n.stage)).toEqual(["invoice", "provider", "chain", "settlement", "bank"]);
    expect(r.map((n) => n.state)).toEqual(["proven", "proven", "proven", "pending", "proven"]);
    expect(r[3].waitingFor).toBe(SETTLEMENT_NOT_TRACKED);
    expect(railModel(r).summary).toBe("Clear line: 4 of 5 steps proven. Settlement batch is pending.");
  });

  it("a provider record without the on-chain transfer is a claim, not proof", () => {
    expect(states(legs({ chain: { state: "missing", suggestions: [] } }))).toEqual(["proven", "claimed", "missing", "pending", "proven"]);
    expect(states(legs({ chain: { state: "unknown", note: "lookup failed" } }))[1]).toBe("claimed");
  });

  it("under review is pending and says it waits for a person, never proven", () => {
    const a = railFromLegs(legs({ bank: { state: "needs_review", reviewId: "REV-1" } }));
    expect(a[4]).toMatchObject({ state: "pending", waitingFor: "a person's review" });
    const b = railFromLegs(legs({ chain: { ...linked, reviewId: "REV-2" } as Leg }));
    expect(b[2].state).toBe("pending");
    expect(b[1].state).toBe("claimed"); // chain not proven, so the provider record stays a claim
  });

  it("a failed chain lookup is pending, not missing; nothing imported says so", () => {
    const r = railFromLegs(legs({ chain: { state: "unknown", note: "x" }, bank: { state: "not_applicable" } }));
    expect(r[2]).toMatchObject({ state: "pending", waitingFor: "a lookup that failed to be retried" });
    expect(r[4]).toMatchObject({ state: "pending", waitingFor: "records of this kind to be imported" });
  });

  it("missing legs break the line in crimson", () => {
    const m = railModel(railFromLegs(legs({ bank: { state: "missing", suggestions: [] } })));
    expect(m.segments[3].style).toBe("break");
    expect(m.summary).toContain("Bank credit is missing.");
  });

  it("the ledger leg is not a proof stage and never changes the rail", () => {
    expect(states(legs({ ledger: { state: "missing", suggestions: [] } }))).toEqual(states(legs()));
  });

  it("renders the same summary in the table rail and the page rail", () => {
    const r = railFromLegs(legs({ chain: { state: "missing", suggestions: [] } }));
    const summary = railModel(r).summary;
    const esc = summary.replace(/'/g, "&#x27;");
    expect(renderToStaticMarkup(h(MiniRail, { nodes: r }))).toContain(esc);
    expect(renderToStaticMarkup(h(EvidenceRail, { nodes: r }))).toContain(esc);
  });
});

const transfer = (over: Partial<ChainTransferRecord> = {}): ChainTransferRecord => ({
  recordId: "c1", kind: "chain_transfer", chain: "ethereum", txHash: "ab".repeat(32), transferIndex: 3, txStatus: "success",
  token: "USDT", tokenContract: USDT_ETHEREUM.toLowerCase(), amount: "100", blockNumber: 1, transfersInTx: 1, ...over,
} as ChainTransferRecord);
const instr = (over: Partial<InstructionRecord> = {}) => ({ recordId: "i1", kind: "instruction", instructionId: "INS-1", chain: "ethereum", token: "USDT", amount: "100", ...over } as InstructionRecord);

describe("chainPill", () => {
  it("the issuer's contract on the asked-for network: no warnings, 0x hash, token · network badge", () => {
    const pill = chainPill(transfer(), instr());
    expect(pill.value).toBe(`0x${"ab".repeat(32)}`);
    const m = hashPillModel(pill);
    expect(m).toMatchObject({ badge: "USDT · Ethereum", warnings: [], tone: "ok" });
  });

  it("a different contract with the same symbol is not the issuer's token (counterfeit), an exception", () => {
    const m = hashPillModel(chainPill(transfer({ tokenContract: "0x" + "11".repeat(20) }), instr()));
    expect(m.tone).toBe("exception");
    expect(m.warnings).toContain("Not the issuer's USDT contract on Ethereum.");
  });

  it("wrong network against the instruction is an exception, said in words", () => {
    const m = hashPillModel(chainPill(transfer({ chain: "tron", txHash: "cd".repeat(32), tokenContract: USDT_TRON }), instr()));
    expect(m.warnings[0]).toBe("Wrong network: arrived on Tron, the invoice asked for Ethereum.");
    expect(chainPill(transfer({ chain: "tron", txHash: "cd".repeat(32) })).value).toBe("cd".repeat(32)); // Tron hashes have no 0x
  });

  it("a network Clearline holds no issuer contract for is unchecked, never assumed fine", () => {
    expect(contractCheck("bsc", "USDT", "0x55d398326f99059ff775485246999027b3197955")).toBe("unchecked");
    expect(contractCheck("ethereum", undefined, "0x1")).toBe("unchecked");
    expect(hashPillModel(chainPill(transfer({ chain: "bsc" }))).warnings).toContain("Token contract not checked yet.");
  });
});
