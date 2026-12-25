/** v4 M3a (B150): the command palette turns transaction, wallet and customer hits into rows with the right links. */
import { describe, expect, it } from "vitest";
import { labelledItems } from "../src/components/ui/CommandPalette";

describe("command palette labelled results", () => {
  it("links a hash and a customer to their payment, a wallet to its transactions, and escapes ids", () => {
    const rows = labelledItems({
      transactions: [{ id: "BK-1/2", label: "0xabc123" }],
      wallets: [{ id: "0x00b0a51", label: "Treasury · 0x00b0a51" }],
      customers: [{ id: "INV 7", label: "Harbourlight (fictional) · INV 7" }],
    });
    expect(rows.map((r) => [r.group, r.label, r.href, r.hint])).toEqual([
      ["Transactions", "0xabc123", "/control/merchant/payments/BK-1%2F2", "Transaction"],
      ["Customers", "Harbourlight (fictional) · INV 7", "/control/merchant/payments/INV%207", "Customer"],
      ["Wallets", "Treasury · 0x00b0a51", "/control/merchant/payments?wallet=0x00b0a51", "Wallet transactions"],
    ]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(3);
  });

  it("escapes a wallet address in the Transactions filter link (base58 and odd input alike)", () => {
    const [sol] = labelledItems({ wallets: [{ id: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", label: "Ops · Solana" }] });
    expect(sol.href).toBe("/control/merchant/payments?wallet=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
    const [odd] = labelledItems({ wallets: [{ id: "a&b=c", label: "odd" }] });
    expect(odd.href).toBe("/control/merchant/payments?wallet=a%26b%3Dc");
  });

  it("ignores a missing or malformed answer (an older server)", () => {
    expect(labelledItems({})).toEqual([]);
    expect(labelledItems({ transactions: [{ id: 1 } as never, null as never], wallets: "x" as never })).toEqual([]);
  });
});
