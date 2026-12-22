import { describe, expect, it } from "vitest";
import type { InvoiceRow } from "@/lib/clearline/merchant/invoices-view";
import { ageBucket, agingReport, daysPastDue, issuedIn, reconciliationReport, reportTab } from "@/lib/clearline/merchant/reports-view";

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

describe("aging (B128: days past due)", () => {
  it("bands on whole days past due, with 0 or less not yet due and 30, 60 and 90 in the younger band", () => {
    expect([-5, 0, 1, 30, 31, 60, 61, 90, 91].map(ageBucket)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4]);
  });
  it("counts from the accounting system's due date on the entity's calendar, else from the issue date", () => {
    expect(daysPastDue({ issuedAt: "2026-10-01T00:00:00.000Z", dueOn: "2026-11-30" }, "2026-12-01", 0)).toEqual({ days: 1, from: "due" });
    expect(daysPastDue({ issuedAt: "2026-10-01T00:00:00.000Z", dueOn: "2026-12-15" }, "2026-12-01", 0)).toEqual({ days: -14, from: "due" });
    // issued 30 Nov 20:00 UTC is 1 Dec in Singapore (UTC+8): due on receipt, not yet late there
    expect(daysPastDue({ issuedAt: "2026-11-30T20:00:00.000Z", dueOn: null }, "2026-12-01", 480)).toEqual({ days: 0, from: "issued" });
    expect(daysPastDue({ issuedAt: "2026-11-30T20:00:00.000Z", dueOn: null }, "2026-12-01", 0)).toEqual({ days: 1, from: "issued" });
    expect(daysPastDue({ issuedAt: "2026-11-01T00:00:00.000Z", dueOn: "30/11/2026" }, "2026-12-01", 0).from).toBe("issued"); // not a date: not used
    expect(daysPastDue({ issuedAt: "2024-01-01T00:00:00.000Z", dueOn: "2024-02-28" }, "2024-03-01", 0).days).toBe(2); // leap day counted
  });
  it("today is each entity's own date", () => {
    const late = Date.parse("2026-12-01T17:00:00.000Z"); // 2 Dec 01:00 in Singapore, still 1 Dec in UTC
    const a = agingReport([row({ entityId: "SG", dueOn: "2026-12-01" }), row({ entityId: "UK", dueOn: "2026-12-01" })], late, (id) => (id === "SG" ? 480 : 0));
    expect(a.invoices.map((i) => [i.row.entityId, i.days, i.bucket])).toEqual([["SG", 1, 1], ["UK", 0, 0]]);
  });
  it("lists what is open per entity and currency, most overdue first, and leaves out paid and void", () => {
    const a = agingReport([row({ dueOn: "2026-12-31" }), row({ orderId: "old", issuedAt: "2026-08-01T00:00:00.000Z", openMinor: "5" }), row({ orderId: "due", dueOn: "2026-11-15", openMinor: "7" }), row({ orderId: "usd", currency: "USD", openMinor: null }), row({ orderId: "paid", state: "paid", openMinor: "0" }), row({ orderId: "over", state: "overpaid", openMinor: "0" }), row({ orderId: "void", state: "void", openMinor: null })], NOW);
    expect(a.invoices.map((i) => [i.row.orderId, i.days, i.from])).toEqual([["old", 122, "issued"], ["usd", 30, "issued"], ["due", 16, "due"], ["INV-1", -30, "due"]]);
    expect(a.lines).toEqual([
      { entityId: "E1", currency: "SGD", count: 3, bucketsMinor: ["100000", "7", "0", "0", "5"], totalMinor: "100012", unstated: 0 },
      { entityId: "E1", currency: "USD", count: 1, bucketsMinor: ["0", "0", "0", "0", "0"], totalMinor: "0", unstated: 1 },
    ]);
  });
  it("an unknown tab opens the reconciliation report", () => { expect(reportTab("x")).toBe("reconciliation"); expect(reportTab("aging")).toBe("aging"); });
});
