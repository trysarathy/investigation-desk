import { describe, expect, it } from "vitest";
import { applyMapping, type ColumnMapping } from "@/lib/clearline/mapping";

/* B96: an invoice file that gives a day and no time is accepted; every other date-time still needs its time. */
const text = (x: unknown) => JSON.stringify(x, (_, v) => (typeof v === "bigint" ? v.toString() : v));
const run = (cell: string, col: Partial<ColumnMapping>) => {
  const r = applyMapping({ headers: ["No", "Amount", "Currency", "Date"], rows: [{ rowNumber: 2, cells: ["INV-1", "10.00", "USD", cell] }] }, {
    fileType: "orders_invoices", columns: { order_id: { header: "No" }, invoice_amount: { header: "Amount" }, currency: { header: "Currency" }, issued_at: { header: "Date", dateFormat: "iso", ...col } } });
  if (!r.ok) throw new Error(JSON.stringify(r.issues));
  return r.rows[0];
};

describe("invoice issue date without a time of day", () => {
  it.each([[480, "2026-11-30T16:00:00.000Z"], [330, "2026-11-30T18:30:00.000Z"], [0, "2026-12-01T00:00:00.000Z"], [-300, "2026-12-01T05:00:00.000Z"]])("counts from the start of that day at offset %i", (offset, instant) => {
    const row = run("2026-12-01", { defaultUtcOffsetMinutes: offset });
    expect(row.status).toBe("accepted");
    expect(row.values.issued_at).toBe(instant);
  });
  it("without a chosen time zone the row is rejected, never guessed", () => {
    const row = run("2026-12-01", {});
    expect(row.status).toBe("rejected");
    expect(text(row)).toContain("utc_offset_unknown");
  });
  it("a date with a time is read exactly as before", () => {
    expect(run("2026-12-01 09:30", { defaultUtcOffsetMinutes: 480 }).values.issued_at).toBe("2026-12-01T01:30:00.000Z");
  });
  it("a payment's own time is still required in a provider export", () => {
    const r = applyMapping({ headers: ["Order", "Address", "Token", "Chain", "Created"], rows: [{ rowNumber: 2, cells: ["INV-1", "TX9KAnU6AP1s6LrqEQdinQap9wRQZT9vQ3", "USDT", "tron", "2026-12-01"] }] }, {
      fileType: "provider_export", columns: { order_id: { header: "Order" }, currency: { constant: "USD" }, deposit_address: { header: "Address" }, token_symbol: { header: "Token" }, network: { header: "Chain" }, token_contract: { derive: "network_and_symbol" }, created_at: { header: "Created", dateFormat: "iso", defaultUtcOffsetMinutes: 480 } } });
    expect(text(r)).toContain("missing_time");
  });
});
