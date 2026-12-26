import { describe, expect, it } from "vitest";
import { ago, invoiceSourceKind, invoiceSourceNote } from "@/lib/clearline/merchant/workbench";

// B208 (mockup 04 "from Xero · synced 1 min ago"): the Open invoices header says where the invoices were read from.
const now = new Date("2026-12-26T01:00:00Z");
describe("workbench invoice source", () => {
  it("knows a read-only pull only by the name the pull writes", () => {
    expect(invoiceSourceKind({ fileType: "ledger_invoices", originalName: "Xero demo company invoices 2026-12-26.csv" })).toBe("xero");
    expect(invoiceSourceKind({ fileType: "ledger_invoices", originalName: "QuickBooks sandbox invoices 2026-12-26.csv" })).toBe("quickbooks");
    expect(invoiceSourceKind({ fileType: "ledger_invoices", originalName: "xero export.csv" })).toBe("ledger_file");
    expect(invoiceSourceKind({ fileType: "ledger_invoices", originalName: "Xero demo company invoices 2026-12-26.csv.bak" })).toBe("ledger_file");
    expect(invoiceSourceKind({ fileType: "orders_invoices", originalName: "orders.csv" })).toBe("invoice_file");
    expect(invoiceSourceKind({ fileType: "bank_statement", originalName: "x.csv" })).toBeNull();
  });
  it("says how long ago in plain words", () => {
    expect(ago("2026-12-26T00:59:30Z", now)).toBe("just now");
    expect(ago("2026-12-26T00:59:00Z", now)).toBe("1 min ago");
    expect(ago("2026-12-25T22:00:00Z", now)).toBe("3 h ago");
    expect(ago("2026-12-20T01:00:00Z", now)).toBe("6 days ago");
    expect(ago("2026-12-26T02:00:00Z", now)).toBe("just now"); // a clock ahead never says "-60 min"
  });
  it("names the one source and its newest read, else how many sources, else nothing", () => {
    expect(invoiceSourceNote([{ source: { kind: "xero", at: "2026-12-26T00:50:00Z" } }, { source: { kind: "xero", at: "2026-12-26T00:59:00Z" } }], now)).toBe("from Xero · synced 1 min ago");
    expect(invoiceSourceNote([{ source: { kind: "invoice_file", at: "2026-12-25T22:00:00Z" } }, { source: null }], now)).toBe("from an invoice file · uploaded 3 h ago");
    expect(invoiceSourceNote([{ source: { kind: "xero", at: "2026-12-26T00:59:00Z" } }, { source: { kind: "ledger_file", at: "2026-12-25T00:00:00Z" } }], now)).toBe("from 2 sources · newest 1 min ago");
    expect(invoiceSourceNote([{ source: null }, {}], now)).toBeNull();
    expect(invoiceSourceNote([], now)).toBeNull();
  });
});
