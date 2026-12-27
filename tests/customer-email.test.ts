import { describe, expect, it } from "vitest";
import { customerEmail, type CustomerEmailInput } from "@/lib/clearline/merchant/customer-email";
import { suggestFix } from "@/lib/clearline/merchant/suggest-fix";

const pay = { network: "Base", txHash: "0x" + "ab".repeat(32), amountBaseUnits: "9007199254740993000001", decimals: 6, symbol: "USDC", when: "3 Dec 2026, 14:05" };
const base: CustomerEmailInput = { ask: "short_amount", reference: "INV-1042", currency: "SGD", decimals: 2, invoiceMinor: 125_000n, creditedMinor: 120_000n, shortMinor: 5_000n, payment: pay };

describe("customer email draft (B254)", () => {
  it("asks for the short amount with exact figures and the payment's own facts", () => {
    const m = customerEmail(base);
    expect(m.subject).toBe("Invoice INV-1042: 50.00 SGD still to pay");
    expect(m.body).toContain("Invoice amount: 1250.00 SGD");
    expect(m.body).toContain("Received: 1200.00 SGD");
    expect(m.body).toContain("Still to pay: 50.00 SGD");
    // token amount beyond 2^53 stays exact
    expect(m.body).toContain("Payment: 9007199254740993.000001 USDC on Base, 3 Dec 2026, 14:05");
    expect(m.body).toContain(`Transaction hash: ${pay.txHash}`);
  });

  it("never invents a name or an amount it does not have", () => {
    const m = customerEmail({ ...base, shortMinor: null, payment: null });
    expect(m.body.startsWith("Hello [name],")).toBe(true);
    expect(m.body).toContain("[your name]");
    expect(m.body).toContain("Still to pay: [amount]");
    expect(m.body).toContain("Payment: [network, transaction hash and date]");
    expect(m.subject).toContain("[amount]");
  });

  it("asks which invoice a payment no invoice claims was for, without an invoice line", () => {
    const m = customerEmail({ ...base, ask: "which_invoice", reference: null, invoiceMinor: null, creditedMinor: null, shortMinor: null });
    expect(m.subject).toBe("Which invoice was this payment for?");
    expect(m.body).not.toContain("Invoice amount");
    expect(m.body).toContain("invoice number it was for");
  });

  it("covers the balance date and a different token", () => {
    expect(customerEmail({ ...base, ask: "balance_date" }).body).toContain("Balance: 50.00 SGD");
    expect(customerEmail({ ...base, ask: "token_sent" }).subject).toBe("Invoice INV-1042: payment received in a different token");
  });

  it("every 'Ask the customer' option says which draft it offers", () => {
    const types = ["M4.tolerance.underpayment", "M4.tolerance.underpayment_beyond_band", "M4.tolerance.unexplained", "M4.partial.balance_link_open", "M2.reference.unidentified_receipt", "M3.currency.token_mismatch"];
    for (const type of types) {
      const ask = suggestFix({ type, amountMinor: 5_000n, currency: "SGD" }).options.find((o) => o.id === "ask_customer");
      expect(ask, type).toBeDefined();
      expect(ask!.ask, type).toBeDefined();
      expect(customerEmail({ ...base, ask: ask!.ask! }).body.length).toBeGreaterThan(0);
    }
  });
});
