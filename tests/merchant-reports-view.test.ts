import { describe, expect, it } from "vitest";
import type { InvoiceRow } from "@/lib/clearline/merchant/invoices-view";
import { ageBucket, ageInDays, agingReport, issuedIn, reconciliationReport, reportTab } from "@/lib/clearline/merchant/reports-view";

const row = (over: Partial<InvoiceRow>): InvoiceRow => ({ orderId: "INV-1", entityId: "E1", issuedAt: "2026-11-01T00:00:00.000Z", currency: "SGD", amountMinor: "100000", token: null, openMinor: "100000", state: "open", hasPayment: false, exceptionId: null, network: null, customer: null, dueOn: null, ...over });
const NOW = Date.parse("2026-12-01T00:00:00.000Z");

describe("reconciliation report", () => {
  it("puts every invoice in one line and ties: invoiced = settled + still open, on each line and in total", () => {
    const rows = [row({}), row({ orderId: "2", state: "paid", openMinor: "0" }), row({ orderId: "3", state: "part_paid", openMinor: "40001" }), row({ orderId: "4", state: "exception" }), row({ orderId: "5", currency: "USD", state: "paid", openMinor: "0", amountMinor: "7" })];
    const [sgd, usd] = reconciliationReport(rows);
    expect(sgd.lines.map((l) => l.state)).toEqual(["paid", "part_paid", "exception", "open"]);
    expect(sgd.lines[1]).toMatchObject({ count: 1, invoicedMinor: "100000", settledMinor: "59999", openMinor: "40001" });
    expect(sgd.total).toEqual({ count: 4, invoicedMinor: "400000", settledMinor: "159999", openMinor: "240001", unstated: 0 });
    for (const c of [sgd, usd]) for (const k of ["invoicedMinor", "settledMinor", "openMinor"] as const) expect(c.lines.reduce((a, l) => a + BigInt(l[k]), 0n)).toBe(BigInt(c.total[k]));
    expect(usd.total).toMatchObject({ count: 1, invoicedMinor: "7" });
  });
  it("counts an unstated amount apart and never adds a void invoice", () => {
    const [r] = reconciliationReport([row({ amountMinor: null, openMinor: null }), row({ state: "part_paid", openMinor: null }), row({ state: "void", openMinor: null }), row({})]);
    expect(r.total).toEqual({ count: 4, invoicedMinor: "100000", settledMinor: "0", openMinor: "100000", unstated: 2 });
  });
  it("is exact beyond a float's integers", () => {
    const [r] = reconciliationReport([row({ amountMinor: "9007199254740993", openMinor: "1", state: "part_paid" }), row({ amountMinor: "2", openMinor: "0", state: "paid" })]);
    expect(r.total).toMatchObject({ invoicedMinor: "9007199254740995", settledMinor: "9007199254740994" });
  });
  it("takes the month from the entity's own calendar", () => {
    const late = row({ issuedAt: "2026-10-31T17:00:00.000Z" }); // 1 Nov 01:00 in Singapore
    expect(issuedIn([late], "E1", "2026-11", 480)).toHaveLength(1);
    expect(issuedIn([late], "E1", "2026-11", 0)).toHaveLength(0);
    expect(issuedIn([late], "E2", "2026-11", 480)).toHaveLength(0);
  });
});

describe("aging", () => {
  it("bands on whole days, with 30, 60 and 90 in the younger band", () => {
    expect([0, 30, 31, 60, 61, 90, 91].map(ageBucket)).toEqual([0, 0, 1, 1, 2, 2, 3]);
    expect(ageInDays("2026-11-01T00:00:00.001Z", NOW)).toBe(29);
    expect(ageInDays("2026-12-05T00:00:00.000Z", NOW)).toBe(0);
  });
  it("lists what is open per entity and currency, oldest first, and leaves out paid and void", () => {
    const a = agingReport([row({}), row({ orderId: "old", issuedAt: "2026-08-01T00:00:00.000Z", openMinor: "5" }), row({ orderId: "usd", currency: "USD", openMinor: null }), row({ orderId: "paid", state: "paid", openMinor: "0" }), row({ orderId: "over", state: "overpaid", openMinor: "0" }), row({ orderId: "void", state: "void", openMinor: null })], NOW);
    expect(a.invoices.map((i) => i.row.orderId)).toEqual(["old", "INV-1", "usd"]);
    expect(a.lines).toEqual([
      { entityId: "E1", currency: "SGD", count: 2, bucketsMinor: ["100000", "0", "0", "5"], totalMinor: "100005", unstated: 0 },
      { entityId: "E1", currency: "USD", count: 1, bucketsMinor: ["0", "0", "0", "0"], totalMinor: "0", unstated: 1 },
    ]);
  });
  it("an unknown tab opens the reconciliation report", () => { expect(reportTab("x")).toBe("reconciliation"); expect(reportTab("aging")).toBe("aging"); });
});
