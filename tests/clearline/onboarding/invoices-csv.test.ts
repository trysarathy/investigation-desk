import { describe, expect, it } from "vitest";
import { checkInvoicesCsv } from "@/lib/clearline/onboarding/invoices-csv";

const enc = (s: string) => new TextEncoder().encode(s);

describe("First close invoices CSV check", () => {
  it("counts invoices and proposes columns from the headers", () => {
    const r = checkInvoicesCsv(enc("Invoice number,Currency,Amount due,Invoice date\nINV-1,SGD,100.00,2026-11-02\nINV-2,SGD,250.50,2026-11-03\n"));
    expect(r.ok).toBe(true);
    expect(r.invoices).toBe(2);
    expect(r.message).toBe("Found 2 invoices. Columns proposed below; you confirm them before anything runs.");
    const byField = Object.fromEntries(r.columns.map((c) => [c.field, c.header]));
    expect(byField).toMatchObject({ order_id: "Invoice number", currency: "Currency", invoice_amount: "Amount due" });
  });

  it("says which needed column is missing, in plain words", () => {
    const r = checkInvoicesCsv(enc("Invoice number,Customer\nINV-1,Acme\n"));
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(expect.arrayContaining(["Currency", "Invoice amount"]));
    expect(r.message).toMatch(/^Found 1 row, but no column for /);
  });

  it("a header with no rows is not a success", () => {
    const r = checkInvoicesCsv(enc("Invoice number,Currency,Amount\n"));
    expect(r).toMatchObject({ ok: false, invoices: 0, message: "The file has a header row but no invoices under it." });
  });

  it("an unreadable file gets a next step, not a stack trace", () => {
    const r = checkInvoicesCsv(new Uint8Array());
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Export the invoices again as CSV/);
  });
});
