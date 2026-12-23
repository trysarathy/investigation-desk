import { describe, expect, it } from "vitest";
import { PROVIDER_MERCHANTS_CSV_HEADER, providerMerchantsCsvRows, type ProviderMerchantsCsvInput } from "../src/lib/clearline/merchant/provider-merchants-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B155: provider console > Merchants "Export CSV". Fictional merchants only. */
const row = (o: Partial<ProviderMerchantsCsvInput>): ProviderMerchantsCsvInput => ({
  name: "Straits Demo Group (fictional)", payments: 46, autoMatchRatePct: 91.3, exceptionsPer100: 6.5,
  exceptionRate: { openBatchNotTied: 1, batchNotTiedPer100: 2.2 }, oldestOpenExceptionAt: "2026-11-30T08:00:00.000Z",
  lastIngestionAt: "2026-12-01T09:30:00.000Z", grantScope: "aggregates", ...o,
});

describe("provider merchants CSV", () => {
  it("one row per merchant in the order given, the table's aggregates and the access words", () => {
    const [head, ...rows] = providerMerchantsCsvRows([row({}), row({ name: "Dunehaven Demo Trading (fictional)", grantScope: "full" })]);
    expect(head).toEqual([...PROVIDER_MERCHANTS_CSV_HEADER]);
    expect(rows).toEqual([
      ["Straits Demo Group (fictional)", "46", "91.3", "6.5", "1", "2.2", "2026-11-30T08:00:00.000Z", "2026-12-01T09:30:00.000Z", "Aggregates only"],
      ["Dunehaven Demo Trading (fictional)", "46", "91.3", "6.5", "1", "2.2", "2026-11-30T08:00:00.000Z", "2026-12-01T09:30:00.000Z", "Full access granted"],
    ]);
  });
  it("nothing to measure says so as the screen does; no times stay empty", () => {
    const [, r] = providerMerchantsCsvRows([row({ payments: 0, autoMatchRatePct: null, exceptionsPer100: null, exceptionRate: { openBatchNotTied: 0, batchNotTiedPer100: null }, oldestOpenExceptionAt: null, lastIngestionAt: null })]);
    expect(r).toEqual(["Straits Demo Group (fictional)", "0", "", "Not measured", "0", "Not measured", "", "", "Aggregates only"]);
  });
  it("a merchant name that looks like a formula is made safe by the caller", () => {
    const [, r] = providerMerchantsCsvRows([row({ name: "=HYPERLINK(\"x\")" })]);
    expect(draftCell(r[0]).startsWith("\"'=")).toBe(true);
  });
  it("carries no merchant id or payment field", () => {
    expect(PROVIDER_MERCHANTS_CSV_HEADER.join(",")).not.toMatch(/id|order|customer|amount/);
  });
});
