import { describe, expect, it } from "vitest";
import { policiesFromWire, suggestMatches, type WbInvoice, type WbPayment } from "@/lib/clearline/merchant/workbench";
import { WORKBENCH_CSV_HEADER, fiatDecimal, workbenchCsvRows } from "@/lib/clearline/merchant/workbench-csv";

// B249: the Reconciliation workbench as one CSV, exact amounts, the suggestion beside its payment, nothing changed.
const policies = policiesFromWire({ E1: { bps: 0, absMinor: "500", combine: "larger" } });
const pay = (o: Partial<WbPayment> = {}): WbPayment => ({
  key: "tron|TX1|0", entityId: "E1", network: "tron", txHash: "TX1", at: "2026-11-05T03:00:00.000Z", from: "TSender", symbol: "USDT", decimals: 6, baseUnits: "1000000000", finalised: true,
  claimOrderId: "INV-1", paymentId: "PP-1", creditedMinor: "100000", currency: "SGD", exceptionId: null, proposal: null, ...o,
});
const inv = (o: Partial<WbInvoice> = {}): WbInvoice => ({ orderId: "INV-1", entityId: "E1", currency: "SGD", issuedAt: "2026-11-01T00:00:00.000Z", network: "tron", openMinor: "100000", amountMinor: "100000", customer: "Fictional Pte Ltd", dueOn: "2026-11-30", ...o });
const col = (name: (typeof WORKBENCH_CSV_HEADER)[number]) => WORKBENCH_CSV_HEADER.indexOf(name);

describe("workbench CSV", () => {
  it("writes one row per payment then per invoice, every row as wide as the header", () => {
    const p = [pay(), pay({ key: "k2", txHash: "TX2", claimOrderId: null, creditedMinor: null })], i = [inv(), inv({ orderId: "INV-2" })];
    const rows = workbenchCsvRows(p, i, suggestMatches(p, i, policies), (id) => (id === "E1" ? "Fictional SG" : ""));
    expect(rows[0]).toEqual([...WORKBENCH_CSV_HEADER]);
    expect(rows.slice(1).map((r) => r[0])).toEqual(["Unmatched payment", "Unmatched payment", "Open invoice", "Open invoice"]);
    for (const r of rows) expect(r).toHaveLength(WORKBENCH_CSV_HEADER.length);
    expect(rows[1][col("entity")]).toBe("Fictional SG");
  });
  it("puts the suggested invoice, rule, band and reason beside its payment", () => {
    const p = [pay()], i = [inv()];
    const [, row] = workbenchCsvRows(p, i, suggestMatches(p, i, policies), () => "");
    expect(row[col("suggested_invoice")]).toBe("INV-1");
    expect(row[col("suggestion_type")]).toBe("1 : 1");
    expect(row[col("suggestion_rule")]).toBe("Exact reference");
    expect(row[col("confidence")]).toBe("High");
    expect(row[col("difference")]).toBe("0.00");
    expect(row[col("reason")]).toMatch(/^Paid to the address issued for INV-1\./);
  });
  it("keeps amounts exact beyond 2^53 and never guesses a currency's decimals", () => {
    const [, row] = workbenchCsvRows([pay({ baseUnits: "123456789012345678901", decimals: 18, creditedMinor: null, currency: null })], [], [], () => "");
    expect(row[col("token_amount")]).toBe("123.456789012345678901");
    expect(row[col("value")]).toBe("");
    expect(fiatDecimal("12345", "SGD")).toBe("123.45");
    expect(fiatDecimal("12345", "XYZ")).toBe("12345 (minor units)");
  });
  it("gives an invoice its open amount, customer and due date, and no payment fields", () => {
    const [, row] = workbenchCsvRows([], [inv({ openMinor: "40000" })], [], () => "");
    expect([row[col("invoice")], row[col("value")], row[col("open_amount")], row[col("from_or_customer")], row[col("due_on")], row[col("tx_hash")]])
      .toEqual(["INV-1", "1000.00", "400.00", "Fictional Pte Ltd", "2026-11-30", ""]);
  });
});
