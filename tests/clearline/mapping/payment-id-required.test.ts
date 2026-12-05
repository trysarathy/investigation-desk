/**
 * A provider export's payments are kept by the provider's payment ID. A mapping with payment facts (received amount,
 * credited amount, executed rate, transaction hash) but no Payment ID used to be accepted, and none of the file's
 * payments came in (every run of the entity then had 0 payments). It is refused with a plain reason. A quotes-only
 * export (no payment facts) still needs no Payment ID. Fictional headers only.
 */
import { describe, expect, it } from "vitest";
import { droppedPayments, validateMapping, type Mapping } from "@/lib/clearline/mapping";

const base: Mapping["columns"] = {
  order_id: { header: "Order Ref" }, currency: { constant: "SGD" }, network: { header: "Chain" }, token_contract: { derive: "network_and_symbol" },
  token_symbol: { header: "Asset" }, deposit_address: { header: "Deposit Address" }, quote_id: { header: "Quote" },
};
const fact = { received_token_amount: { header: "Amount Received" }, credited_fiat: { header: "Credited (SGD)" }, executed_rate: { header: "Rate" }, tx_hash: { header: "Tx Hash" } };
const check = (columns: Mapping["columns"]) => validateMapping({ fileType: "provider_export", columns });

describe("Payment ID with a provider export's payments", () => {
  for (const [k, v] of Object.entries(fact)) {
    it(`${k} without Payment ID is refused, saying why`, () => {
      const r = check({ ...base, [k]: v });
      expect(r.ok).toBe(false);
      expect(r.ok ? [] : r.issues).toContainEqual(expect.objectContaining({ code: "payment_id_unmapped", field: "payment_id", message: expect.stringContaining("Payment ID must be mapped") }));
      expect(droppedPayments({ fileType: "provider_export", columns: { ...base, [k]: v } })).toBe(true);
    });
  }
  it("with Payment ID (and its companions) it is accepted", () => {
    const r = check({ ...base, ...fact, payment_id: { header: "Payment ID" }, status: { header: "Status", statusValueMap: { Paid: "paid" } } });
    expect(r.ok ? [] : r.issues).toEqual([]);
  });
  it("a quotes-only export needs no Payment ID", () => {
    expect(check(base).ok).toBe(true);
    expect(droppedPayments({ fileType: "provider_export", columns: base })).toBe(false);
  });
  it("other file types are not affected", () => {
    expect(droppedPayments({ fileType: "orders_invoices", columns: { tx_hash: { header: "x" } } })).toBe(false);
  });
});
