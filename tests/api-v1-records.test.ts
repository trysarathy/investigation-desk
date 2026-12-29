import { describe, expect, it } from "vitest";
import { apiException, apiMatch, decimalMinor, decodeKey, encodeKey } from "@/lib/clearline/api-v1/records";

// v4 M5 part 3. Fictional values.
describe("exact amounts in /v1", () => {
  it("keeps every digit past 2^53, the sign, and small amounts", () => {
    expect(decimalMinor("900719925474099301", "SGD")).toBe("9007199254740993.01");
    expect(decimalMinor("-32400", "SGD")).toBe("-324.00");
    expect(decimalMinor("-5", "USD")).toBe("-0.05");
    expect(decimalMinor("0", "AED")).toBe("0.00");
  });
  it("an unknown amount is null, never zero", () => {
    const m = apiMatch({ orderId: "A-1", entityId: "E", decision: "exception", ruleId: "R", settled: false, decidedAt: new Date(0), reason: "x", invoiceMinor: null, creditedMinor: null, openMinor: null, currency: "SGD",
      differences: [{ type: "price_token_mismatch", amountMinor: null, currency: "SGD" }], transfers: [], facts: [] });
    expect([m.invoice_amount, m.credited_amount, m.open_amount, m.differences[0].amount]).toEqual([null, null, null, null]);
    expect(m.reason_facts).toEqual([]);
  });
  it("a receipt no invoice claims is in its token's units, due by its type's age target", () => {
    const e = apiException({ id: "EX-UR-tron-ab-0", orderId: null, entityId: "E", type: "M2.reference.unidentified_receipt", queueStatus: "open", amount: { kind: "token", base: "12340000", decimals: 6, symbol: "USDT" }, receipt: { network: "tron", txHash: "ab", logIndex: 0 },
      ownerRole: "Finance", ownerUserId: "u1", reason: "r", nextStep: "n", openedAt: "2026-11-24T00:00:00.000Z", closedAt: null, suggestion: null });
    expect(e).toMatchObject({ amount: { value: "12.34", currency: "USDT" }, transfer_id: "tron:ab:0", due_at: "2026-11-29T00:00:00.000Z", assigned: true });
    expect(JSON.stringify(e)).not.toContain("u1"); // who it is assigned to is not returned
  });
  it("a transfer-level exception names the transfer it was raised on, and its token amount (B297)", () => {
    const base = { orderId: null, entityId: "E", queueStatus: "open" as const, amount: null, receipt: null, ownerRole: "Finance", ownerUserId: null, reason: "r", nextStep: "n", openedAt: "2026-11-24T00:00:00.000Z", closedAt: null, suggestion: null };
    const e = apiException({ ...base, id: "EX-tx1-3", type: "M5.safety.counterfeit_token", seen: { network: "tron", txHash: "tx1", logIndex: 3, amount: { kind: "token", base: "50000000", decimals: 6, symbol: "unknown token" } } });
    expect(e).toMatchObject({ amount: { value: "50.00", currency: "unknown token" }, transfer_id: "tron:tx1:3", invoice_id: null });
    // nothing stored to name: both stay null, never guessed
    expect(apiException({ ...base, id: "EX-tx2-0", type: "M5.safety.counterfeit_token", seen: null })).toMatchObject({ amount: null, transfer_id: null });
    expect(apiException({ ...base, id: "EX-tx2-0", type: "M5.safety.counterfeit_token", seen: { network: "tron", txHash: "tx2", logIndex: 0, amount: null } })).toMatchObject({ amount: null, transfer_id: "tron:tx2:0" });
  });
});

it("a cursor round-trips and anything else is refused", () => {
  expect(decodeKey(encodeKey(["BK-é", "x"]), 2)).toEqual(["BK-é", "x"]);
  for (const s of ["", "abc", encodeKey(["a"]), encodeKey(["a", ""]), Buffer.from("[1,2]").toString("base64url")]) expect(decodeKey(s, 2)).toBeNull();
});
