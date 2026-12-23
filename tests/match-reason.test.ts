import { describe, expect, it } from "vitest";
import { buildLineage, type LineageInput } from "@/lib/clearline/merchant/lineage";
import { matchReasonLine, matchReasons, paidAfter, type ReasonInput } from "@/lib/clearline/merchant/match-reason";

const H = "9F3a7c0e";
const base: ReasonInput = {
  decision: "matched", differences: 0, issuedAt: "2026-12-01T02:02:00.000Z", utcOffsetMinutes: 480,
  transfers: [{ network: "tron", txHash: H, timestamp: "2026-12-01T02:14:22.000Z", quoteId: "Q-1" }],
  records: [{ transferRef: { network: "tron", txHash: H.toLowerCase() } }],
};

describe("v4 M2: why a payment matches its invoice", () => {
  it("says amount, address, provider record and time, from the stored record", () => {
    expect(matchReasonLine(base)).toBe("Amount equal · paid to the address issued for this invoice · provider record names this transaction · paid 12 min after the invoice");
  });
  it("leaves out what is not on record instead of guessing", () => {
    expect(matchReasons({ ...base, records: [{}], transfers: [{ ...base.transfers[0], quoteId: undefined }], issuedAt: "" })).toEqual(["Amount equal"]);
    // the same hash on another chain is another transaction, and Solana signatures are case sensitive
    expect(matchReasonLine({ ...base, records: [{ transferRef: { network: "ethereum", txHash: H } }] })).not.toContain("provider");
    const sol = { ...base, transfers: [{ ...base.transfers[0], network: "solana" }] };
    expect(matchReasonLine({ ...sol, records: [{ transferRef: { network: "solana", txHash: H.toLowerCase() } }] })).not.toContain("provider");
    expect(matchReasonLine({ ...sol, records: [{ transferRef: { network: "solana", txHash: H } }] })).toContain("provider record names this transaction");
  });
  it("never calls a difference equal, and gives no reason for a payment that is not closed", () => {
    expect(matchReasons({ ...base, decision: "matched_with_difference", differences: 1 })[0]).toBe("Amount within your tolerance");
    for (const decision of ["exception", "suggested_for_review"]) expect(matchReasonLine({ ...base, decision })).toBeNull();
    expect(matchReasonLine({ ...base, transfers: [] })).toBeNull();
  });
  it("speaks for every transfer of a payment in parts, or not at all", () => {
    const second = { network: "ethereum", txHash: "0xAB", timestamp: "2026-12-01T01:00:00.000Z", linkId: "L-2" };
    const two = { ...base, transfers: [...base.transfers, second] };
    expect(matchReasonLine(two)).toBe("Amount equal · all 2 transfers paid to addresses issued for this invoice · first paid 1 h before the invoice");
    expect(matchReasonLine({ ...two, records: [...base.records, { transferRef: { network: "ethereum", txHash: "0xab" } }] })).toContain("provider records name every transaction");
  });
  it("B138: says the sender is a registered wallet only when the address list records it for every transfer", () => {
    const reg = { ...base.transfers[0], senderFacts: ["registered_wallet"] };
    expect(matchReasonLine({ ...base, transfers: [reg] })).toBe("Amount equal · paid to the address issued for this invoice · provider record names this transaction · sender is a registered wallet · paid 12 min after the invoice");
    // another fact, no fact, or no facts stored (rows decided before the field) say nothing about the sender
    for (const senderFacts of [["intermediate_wallet"], ["exchange_hot_wallet"], ["unknown"], [], undefined]) expect(matchReasonLine({ ...base, transfers: [{ ...reg, senderFacts }] })).not.toContain("sender");
    const other = { network: "ethereum", txHash: "0xAB", timestamp: "2026-12-01T03:00:00.000Z", linkId: "L-2" };
    expect(matchReasonLine({ ...base, transfers: [reg, other] })).not.toContain("sender");
    expect(matchReasonLine({ ...base, transfers: [reg, { ...other, senderFacts: ["unknown", "registered_wallet"] }] })).toContain("every sender is a registered wallet");
    // a payment that is not closed still gets no reasons at all
    expect(matchReasonLine({ ...base, decision: "exception", transfers: [reg] })).toBeNull();
  });
  it("counts minutes, hours and days, and whole days when the invoice carries only a date", () => {
    const at = "2026-12-01T03:30:00.000Z";
    expect(paidAfter("2026-12-01T03:30:20.000Z", at, 480)).toBe("paid within a minute of the invoice");
    expect(paidAfter("2026-12-01T05:45:00.000Z", at, 480)).toBe("paid 2 h after the invoice");
    expect(paidAfter("2026-12-04T03:31:00.000Z", at, 480)).toBe("paid 3 days after the invoice");
    // midnight UTC and midnight in Singapore are both "a date with no time"
    expect(paidAfter("2026-12-01T09:00:00.000Z", "2026-12-01T00:00:00.000Z", 480)).toBe("paid on the invoice date");
    expect(paidAfter("2026-12-01T17:00:00.000Z", "2026-12-01T00:00:00.000Z", 480)).toBe("paid 1 day after the invoice date");
    expect(paidAfter("2026-12-03T03:00:00.000Z", "2026-11-30T16:00:00.000Z", 480)).toBe("paid 2 days after the invoice date");
    expect(paidAfter("2026-11-29T03:00:00.000Z", "2026-11-30T16:00:00.000Z", 480)).toBe("paid 2 days before the invoice date");
    expect(paidAfter("bad", at, 480)).toBeNull();
  });
  it("is the first line under Match in the lineage, and absent when there is none", () => {
    const step = (reason?: string | null) => buildLineage({ orderId: "INV-1", transfer: null, pendingTransfers: 0, decision: "matched", ruleId: "R", differences: [], journal: null, sync: null, postingEnabled: false, reason } satisfies LineageInput)[2].detail;
    expect(step("Amount equal")[0]).toBe("Amount equal");
    expect(step(null)).toHaveLength(1);
  });
});
