import { describe, expect, it } from "vitest";
import { dueState, dueWords, filterInvoices, invoiceState, ledgerFacts, withOwnDue, invoiceTab, invoiceTabs, openTotals, type InvoiceFacts, type InvoiceRow } from "@/lib/clearline/merchant/invoices-view";

const policy = { tolerancePct: 0, toleranceAbsMinor: 100n, toleranceCombine: "larger" as const };
const facts = (over: Partial<InvoiceFacts> = {}): InvoiceFacts => ({ stored: "open", decision: null, amountMinor: 100_000n, currency: "SGD", approvedMinor: [], policy, ...over });
const row = (over: Partial<InvoiceRow>): InvoiceRow => ({ orderId: "INV-1", entityId: "E1", issuedAt: "2026-11-01T00:00:00.000Z", currency: "SGD", amountMinor: "100000", token: null, openMinor: "100000", state: "open", hasPayment: false, exceptionId: null, network: null, customer: null, dueOn: null, ...over });

describe("invoice status (v4 Invoices)", () => {
  it("comes from the closed match first, then approved allocations, then the file, then a waiting match", () => {
    expect(invoiceState(facts())).toEqual({ state: "open", openMinor: 100_000n });
    expect(invoiceState(facts({ decision: "matched" }))).toEqual({ state: "paid", openMinor: 0n });
    expect(invoiceState(facts({ decision: "matched_with_difference" }))).toEqual({ state: "paid_difference", openMinor: 0n });
    expect(invoiceState(facts({ decision: "exception" }))).toEqual({ state: "exception", openMinor: 100_000n });
    expect(invoiceState(facts({ decision: "suggested_for_review" })).state).toBe("review");
    expect(invoiceState(facts({ stored: "paid", decision: "exception" })).state).toBe("paid");
    expect(invoiceState(facts({ stored: "void", decision: "matched" }))).toEqual({ state: "void", openMinor: null });
  });

  it("subtracts approved allocations exactly, and closes only within tolerance", () => {
    expect(invoiceState(facts({ decision: "exception", approvedMinor: [30_000n, 20_001n] }))).toEqual({ state: "part_paid", openMinor: 49_999n });
    expect(invoiceState(facts({ approvedMinor: [99_900n] }))).toEqual({ state: "paid", openMinor: 0n });
    expect(invoiceState(facts({ approvedMinor: [99_899n] }))).toEqual({ state: "part_paid", openMinor: 101n });
    expect(invoiceState(facts({ approvedMinor: [100_101n] })).state).toBe("overpaid");
    const big = 9_007_199_254_740_993n; // beyond a float's exact integers
    expect(invoiceState(facts({ amountMinor: big, approvedMinor: [1_000n] })).openMinor).toBe(big - 1_000n);
  });

  it("never invents an open amount the records do not state", () => {
    expect(invoiceState(facts({ stored: "part_paid" }))).toEqual({ state: "part_paid", openMinor: null });
    expect(invoiceState(facts({ amountMinor: null }))).toEqual({ state: "open", openMinor: null });
    expect(invoiceState(facts({ amountMinor: null, decision: "matched" }))).toEqual({ state: "paid", openMinor: null });
  });
});

describe("tabs, filters and totals", () => {
  const rows = [row({}), row({ orderId: "INV-2", state: "paid_difference", openMinor: "0" }), row({ orderId: "INV-3", state: "exception", currency: "USD", entityId: "E2", openMinor: "250" }), row({ orderId: "INV-4", state: "part_paid", openMinor: null }), row({ orderId: "INV-5", state: "void", openMinor: null })];
  it("counts every invoice in exactly one tab besides All", () => {
    const tabs = invoiceTabs(rows, "paid");
    expect(tabs.map((t) => [t.id, t.count])).toEqual([["all", 5], ["open", 1], ["part_paid", 1], ["review", 0], ["exception", 1], ["paid", 1], ["void", 1]]);
    expect(tabs.filter((t) => t.current).map((t) => t.id)).toEqual(["paid"]);
    expect(invoiceTab("nonsense")).toBe("all");
  });
  it("adds open amounts per currency only, and says how many are not stated", () => {
    expect(openTotals(rows)).toEqual({ totals: [{ currency: "SGD", minor: "100000" }, { currency: "USD", minor: "250" }], unstated: 1 });
    expect(filterInvoices(rows, { entity: "E2", currency: null }).map((r) => r.orderId)).toEqual(["INV-3"]);
    expect(filterInvoices(rows, { entity: "E2", currency: "SGD" })).toEqual([]);
  });
});

describe("due date and customer (B127)", () => {
  it("counts whole days on the entity's calendar, and only for unpaid invoices", () => {
    expect(dueState("2026-12-10", "open", "2026-12-22")).toEqual({ days: 12, overdue: true });
    expect(dueState("2026-12-22", "part_paid", "2026-12-22")).toEqual({ days: 0, overdue: false });
    expect(dueState("2026-12-25", "exception", "2026-12-22")).toEqual({ days: 3, overdue: false });
    for (const st of ["paid", "paid_difference", "overpaid", "void"] as const) expect(dueState("2026-12-01", st, "2026-12-22")).toBeNull();
    expect(dueState(null, "open", "2026-12-22")).toBeNull();
    expect(dueState("22/12/2026", "open", "2026-12-22")).toBeNull();
    // across a month and a leap day, no clock involved
    expect(dueState("2028-02-28", "open", "2028-03-01")).toEqual({ days: 2, overdue: true });
    expect([{ days: 12, overdue: true }, { days: 0, overdue: false }, { days: 3, overdue: false }].map(dueWords)).toEqual(["12 d overdue", "Due today", "Due in 3 d"]);
  });

  it("takes the ledger invoice by order reference, then invoice number, same entity only, never an ambiguous one", () => {
    const f = ledgerFacts([
      { entityId: "E1", invoiceNumber: "INV-0001", orderRef: "SG-1001", contact: "Harbour Co (fictional)", dueOn: "2026-11-15" },
      { entityId: "E1", invoiceNumber: "SG-1002", orderRef: null, contact: "  ", dueOn: null },
      { entityId: "E1", invoiceNumber: "INV-0007", orderRef: "SG-DUP", contact: "A (fictional)", dueOn: "2026-11-01" },
      { entityId: "E1", invoiceNumber: "INV-0008", orderRef: "SG-DUP", contact: "B (fictional)", dueOn: "2026-11-02" },
      { entityId: "E2", invoiceNumber: "INV-0009", orderRef: "SG-2001", contact: "Other entity (fictional)", dueOn: "2026-11-03" },
    ]);
    expect(f("E1", "SG-1001")).toEqual({ customer: "Harbour Co (fictional)", dueOn: "2026-11-15" });
    expect(f("E1", "SG-1002")).toEqual({ customer: null, dueOn: null });
    expect(f("E1", "SG-DUP")).toEqual({ customer: null, dueOn: null });
    expect(f("E1", "SG-2001")).toEqual({ customer: null, dueOn: null });
    expect(f("E2", "SG-2001")).toEqual({ customer: "Other entity (fictional)", dueOn: "2026-11-03" });
  });
});

describe("the orders file's own due date (B129)", () => {
  it("is used only when the accounting system has none, and never a malformed one", () => {
    expect(withOwnDue({ customer: "A (sample)", dueOn: "2026-12-01" }, "2026-11-20")).toEqual({ customer: "A (sample)", dueOn: "2026-12-01" });
    expect(withOwnDue({ customer: null, dueOn: null }, "2026-11-20")).toEqual({ customer: null, dueOn: "2026-11-20" });
    expect(withOwnDue({ customer: null, dueOn: null }, null)).toEqual({ customer: null, dueOn: null });
    expect(withOwnDue({ customer: null, dueOn: null }, "20/11/2026")).toEqual({ customer: null, dueOn: null });
    // B131: the customer the orders file names, only when the accounting system has none
    expect(withOwnDue({ customer: "A (sample)", dueOn: null }, null, "B (sample)")).toEqual({ customer: "A (sample)", dueOn: null });
    expect(withOwnDue({ customer: null, dueOn: null }, null, "B (sample)")).toEqual({ customer: "B (sample)", dueOn: null });
    expect(withOwnDue({ customer: null, dueOn: null }, null, "   ")).toEqual({ customer: null, dueOn: null });
  });
});
