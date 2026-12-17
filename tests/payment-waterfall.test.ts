/**
 * v3 Step 7 (WOW 3): the cost waterfall on the payment page, built only from the records linked to the payment.
 * The payments view links on identifiers, so no tolerance applies: any difference is shown in full and stays open.
 * Fees the provider reports as separate rows are listed beside the waterfall, never netted out of the transfer.
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { decimalToMinor, waterfallFromPayment } from "../src/lib/payments/rail";
import { waterfallModel } from "../src/components/ui/waterfall";
import { CostWaterfall } from "../src/components/ui/CostWaterfall";
import type { ChainTransferRecord, InstructionRecord, ProviderRecord } from "../src/lib/payments/types";

const base = { identifiers: [], observedTime: "2026-10-21T00:00:00Z", sources: [], original: {} };
const ins = (amount: string, token = "USDT"): InstructionRecord => ({ ...base, recordId: "i1", kind: "instruction", instructionId: "INS-1", amount, token: token as InstructionRecord["token"], chain: "tron" });
const tx = (amount: string | undefined, over: Partial<ChainTransferRecord> = {}): ChainTransferRecord => ({
  ...base, recordId: `c-${amount}-${over.transferIndex ?? 0}`, kind: "chain_transfer", chain: "tron", txHash: "ab", txStatus: "success", token: "USDT", amount, blockNumber: 1, transfersInTx: 1, ...over,
});
const fee = (amount: string): ProviderRecord => ({ ...base, recordId: `f-${amount}`, kind: "provider", provider: "p", providerPaymentId: "TX-1F", type: "fee", statusRaw: "COMPLETE", statusMeaning: "provider_reports_complete", amount, currency: "USDT" });

describe("decimalToMinor", () => {
  it("is exact and keeps the sign", () => {
    expect(decimalToMinor("655.000000", 6)).toBe(655_000_000n);
    expect(decimalToMinor("1999.99", 6)).toBe(1_999_990_000n);
    expect(decimalToMinor("-1.5", 2)).toBe(-150n);
    expect(() => decimalToMinor("1.2345", 2)).toThrow();
    expect(decimalToMinor("1.230000", 2)).toBe(123n);
    expect(() => decimalToMinor("1e3", 2)).toThrow();
  });
});

describe("waterfallFromPayment", () => {
  it("exact payment: residual 0, said in words, no tolerance claimed", () => {
    const w = waterfallFromPayment(ins("655.000000"), [tx("655.000000")], []);
    expect(w.input).not.toBeNull();
    const m = waterfallModel(w.input!);
    expect(m.residual).toBe("0.000000");
    expect(m.sentence).toBe("Received exactly what was expected.");
  });

  it("short payment: signed residual, and no tolerance means it stays open", () => {
    const w = waterfallFromPayment(ins("100.00"), [tx("99.875")], []);
    const m = waterfallModel(w.input!);
    expect(m.residual).toBe("-0.125");
    expect(m.withinTolerance).toBe(false);
    expect(m.sentence).toBe("Received 0.125 USDT less than expected. No tolerance applies on this page, so the difference stays open.");
  });

  it("an 18-decimal chain amount ending in zeros shows at the instruction's precision, never rounded", () => {
    const m = waterfallModel(waterfallFromPayment(ins("1999.99"), [tx("1999.990000000000000000")], []).input!);
    expect(m.rows[0].running).toBe("1999.99");
    expect(m.residual).toBe("0.00");
    const odd = waterfallModel(waterfallFromPayment(ins("1999.99"), [tx("1999.989999999999999999")], []).input!);
    expect(odd.residual).toBe("-0.000000000000000001");
  });

  it("two transfers are summed; failed and amount-less transfers are not received", () => {
    const w = waterfallFromPayment(ins("10"), [tx("4", { transferIndex: 1 }), tx("6", { transferIndex: 2 }), tx("10", { txStatus: "failed", transferIndex: 3 }), tx(undefined)], []);
    expect(waterfallModel(w.input!).residual).toBe("0");
  });

  it("separate provider fee rows are listed, never deducted from the transfer", () => {
    const w = waterfallFromPayment(ins("655.000000"), [tx("655.000000")], [fee("1.50")]);
    expect(w.input!.steps).toEqual([]);
    expect(w.notes).toContain("Provider fees reported as separate rows (not deducted from the transfer): 1.50 USDT.");
  });

  it("says why there is no waterfall instead of guessing", () => {
    expect(waterfallFromPayment(undefined, [tx("1")], []).reason).toBe("No invoice or instruction is linked, so there is no amount to start from.");
    expect(waterfallFromPayment(ins("1"), [], []).reason).toBe("No on-chain transfer is linked yet, so nothing has been received to compare.");
    expect(waterfallFromPayment(ins("1", "USDC"), [tx("1")], []).reason).toBe("The transfer is in USDT but the instruction asks for USDC. No exchange rate is recorded, so the difference is not computed.");
    expect(waterfallFromPayment(ins("abc"), [tx("1")], []).reason).toMatch(/not a plain decimal/);
  });

  it("renders the waterfall table with the signed residual and no tolerance label", () => {
    const w = waterfallFromPayment(ins("100.00"), [tx("99.875")], []);
    const html = renderToStaticMarkup(h(CostWaterfall, w.input!));
    expect(html).toContain("-0.125");
    expect(html).toContain("Difference (no tolerance)");
    expect(html).not.toContain("±0.000");
  });
});
