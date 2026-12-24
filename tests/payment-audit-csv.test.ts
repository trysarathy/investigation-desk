import { describe, expect, it } from "vitest";
import { PAYMENT_AUDIT_CSV_HEADER, paymentAuditCsvRows } from "../src/lib/clearline/merchant/payment-audit-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

describe("Payment audit history CSV rows (B160)", () => {
  it("keeps the screen's order and words, time in UTC, one row per action", () => {
    const rows = paymentAuditCsvRows("BK-1", [
      { seq: 9, at: "2026-11-04T10:00:00.000Z", actor: "Mina Tan", action: "merchant_writeoff_approved", summary: "Approved the write-off v1." },
      { seq: 3, at: "2026-11-03T08:30:00+08:00", actor: "Clearline", action: "merchant_reconciled", summary: "Reconciled: Matched." },
    ]);
    expect(rows[0]).toEqual([...PAYMENT_AUDIT_CSV_HEADER]);
    expect(rows.slice(1)).toEqual([
      ["BK-1", "9", "2026-11-04T10:00:00.000Z", "Mina Tan", "merchant_writeoff_approved", "Approved the write-off v1."],
      ["BK-1", "3", "2026-11-03T00:30:00.000Z", "Clearline", "merchant_reconciled", "Reconciled: Matched."],
    ]);
  });
  it("an empty history is the header only", () => {
    expect(paymentAuditCsvRows("BK-1", [])).toEqual([[...PAYMENT_AUDIT_CSV_HEADER]]);
  });
  it("a note that starts like a formula is made safe by the caller", () => {
    const [, r] = paymentAuditCsvRows("BK-1", [{ seq: 1, at: "2026-11-01T00:00:00Z", actor: "=cmd", action: "x", summary: "+1, a \"quote\"" }]);
    const line = r.map(draftCell).join(",");
    expect(line).not.toMatch(/,=cmd/);
    expect(line).not.toMatch(/,\+1/);
  });
});
