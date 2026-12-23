import { describe, expect, it } from "vitest";
import { PROVIDER_PILOT_CSV_HEADER, providerPilotCsvRows, type ProviderPilotCsvInput } from "../src/lib/clearline/merchant/provider-pilot-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B156: provider console > Pilot metrics > Per merchant "Export CSV". Fictional merchants only. */
const row = (o: Partial<ProviderPilotCsvInput>): ProviderPilotCsvInput => ({
  name: "Straits Demo Group (fictional)", payments: 46, autoMatchedPct: 91.3, reviewed: 2, reviewedWrong: 1, exceptionsPer100: 6.5,
  exceptionRate: { openExceptions: 3, reconciledPayments: 46, openBatchNotTied: 1 }, medianMinutesToResolve: 135.5,
  batches: 4, batchesTied: 3, minutesLogged: 35, ...o,
});

describe("provider pilot metrics CSV", () => {
  it("one row per merchant in the order given; '1 of 2' becomes two counts; the median stays in minutes", () => {
    const [head, ...rows] = providerPilotCsvRows([row({}), row({ name: "Dunehaven Demo Trading (fictional)", reviewed: 0, reviewedWrong: 0 })]);
    expect(head).toEqual([...PROVIDER_PILOT_CSV_HEADER]);
    expect(rows).toEqual([
      ["Straits Demo Group (fictional)", "46", "91.3", "2", "1", "6.5", "3", "46", "1", "135.5", "4", "3", "35"],
      ["Dunehaven Demo Trading (fictional)", "46", "91.3", "0", "0", "6.5", "3", "46", "1", "135.5", "4", "3", "35"],
    ]);
  });
  it("nothing to measure: the rate says so as the screen does; no automatic rate and no median stay empty", () => {
    const [, r] = providerPilotCsvRows([row({ payments: 0, autoMatchedPct: null, exceptionsPer100: null, exceptionRate: { openExceptions: 0, reconciledPayments: 0, openBatchNotTied: 0 }, medianMinutesToResolve: null })]);
    expect(r).toEqual(["Straits Demo Group (fictional)", "0", "", "2", "1", "Not measured", "0", "0", "0", "", "4", "3", "35"]);
  });
  it("a merchant name that looks like a formula is made safe by the caller", () => {
    const [, r] = providerPilotCsvRows([row({ name: "=HYPERLINK(\"x\")" })]);
    expect(draftCell(r[0]).startsWith("\"'=")).toBe(true);
  });
  it("carries no merchant id, payment, reviewer or customer field", () => {
    expect(PROVIDER_PILOT_CSV_HEADER.join(",")).not.toMatch(/_id\b|\bid\b|order|customer|amount|email|reviewer/);
  });
});
