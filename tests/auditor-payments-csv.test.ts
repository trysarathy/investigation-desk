import { describe, expect, it } from "vitest";
import { AUDITOR_PAYMENTS_CSV_HEADER, auditorPaymentsCsvRows, type AuditorPaymentCsvInput } from "../src/lib/clearline/merchant/auditor-payments-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B152: Audit > "Payments in the period" "Export CSV". Fictional payments only. */
const p = (o: Partial<AuditorPaymentCsvInput>): AuditorPaymentCsvInput => ({
  orderId: "ORD-1", entityId: "ENT-1", months: ["2026-11"], decision: "auto_matched", bankEvidence: "Imported, confirmed", settled: false, ...o,
});

describe("auditor payments CSV", () => {
  it("lists the payments in the order given with the screen's words", () => {
    const [head, ...rows] = auditorPaymentsCsvRows([p({ orderId: "ORD-2", decision: "needs_review", settled: true }), p({})], ["2026-11"]);
    expect(head).toEqual([...AUDITOR_PAYMENTS_CSV_HEADER]);
    expect(rows[0]).toEqual(["ORD-2", "ENT-1", "2026-11", "needs review", "Imported, confirmed", "Settled"]);
    expect(rows[1]).toEqual(["ORD-1", "ENT-1", "2026-11", "auto matched", "Imported, confirmed", "Not settled"]);
  });
  it("names only the months inside the granted period; no payments is the header alone", () => {
    expect(auditorPaymentsCsvRows([p({ months: ["2026-10", "2026-11"] })], ["2026-11"])[1][2]).toBe("2026-11");
    expect(auditorPaymentsCsvRows([p({ months: ["2026-10", "2026-11"] })], ["2026-10", "2026-11"])[1][2]).toBe("2026-10 2026-11");
    expect(auditorPaymentsCsvRows([], ["2026-11"])).toEqual([[...AUDITOR_PAYMENTS_CSV_HEADER]]);
  });
  it("a payment id that looks like a formula is made safe for a spreadsheet", () => {
    expect(draftCell(auditorPaymentsCsvRows([p({ orderId: "=1+1" })], ["2026-11"])[1][0]).startsWith("\"'=")).toBe(true);
  });
});
