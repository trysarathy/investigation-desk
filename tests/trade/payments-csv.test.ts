import { describe, expect, it } from "vitest";
import { TRADE_PAYMENTS_CSV_HEADER, tradePaymentsCsvRows } from "../../src/lib/trade/payments-csv";

const bank = { id: "l1", kind: "bank_line", ref: "FICT-WW-1", amount: "50,000.00 USD", evidence: "Fictional seed line", counted: true, reason: null, linkedAt: "2026-11-28T01:00:00.000Z", note: null };

describe("Trade case payments CSV rows (B265)", () => {
  it("header then one row per linked record, in order, in the screen's words", () => {
    const r = tradePaymentsCsvRows("WW-1", [bank, { ...bank, id: "l2", kind: "chain_transfer", ref: "base:0xabc#3", amount: "12.345678 USDC", counted: false, reason: "Not counted at an assumed rate.", note: "Deposit (fictional)" }]);
    expect(r[0]).toEqual([...TRADE_PAYMENTS_CSV_HEADER]);
    expect(r[1]).toEqual(["WW-1", "Bank line", "FICT-WW-1", "50,000.00 USD", "Fictional seed line", "Yes", "", "", "2026-11-28T01:00:00.000Z", "l1"]);
    expect(r[2].slice(1, 8)).toEqual(["Stablecoin transfer", "base:0xabc#3", "12.345678 USDC", "Fictional seed line", "No", "Not counted at an assumed rate.", "Deposit (fictional)"]);
    expect(r.every((row) => row.length === TRADE_PAYMENTS_CSV_HEADER.length)).toBe(true);
  });
  it("no linked record: the header only", () => expect(tradePaymentsCsvRows("WW-1", [])).toEqual([[...TRADE_PAYMENTS_CSV_HEADER]]));
});
