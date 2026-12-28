import { describe, expect, it } from "vitest";
import { NET_MOVEMENT_CSV_HEADER, netMovementCsvRows } from "../src/lib/clearline/merchant/net-movement-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B266: Close > "Net movement by account if every proposal were posted" "Export CSV". Fictional figures only. */
describe("net movement by account CSV", () => {
  it("one row per account in the order given, the screen's account words, exact signed amounts (debit positive)", () => {
    const [head, ...rows] = netMovementCsvRows("ENT-1", "2026-11", "SGD", { provider_clearing: "900719925474099312", accounts_receivable: "-900719925474099312", bank: "-5" });
    expect(head).toEqual([...NET_MOVEMENT_CSV_HEADER]);
    // beyond 2^53: never through a float
    expect(rows[0]).toEqual(["ENT-1", "2026-11", "provider_clearing", "Provider clearing", "SGD", "9007199254740993.12"]);
    expect(rows[1]).toEqual(["ENT-1", "2026-11", "accounts_receivable", "Accounts receivable", "SGD", "-9007199254740993.12"]);
    expect(rows[2][5]).toBe("-0.05");
  });
  it("an account the screen has no words for keeps its code; no proposals is the header alone", () => {
    expect(netMovementCsvRows("E", "2026-11", "USD", { odd_account: "100" })[1].slice(2, 4)).toEqual(["odd_account", "odd_account"]);
    expect(netMovementCsvRows("E", "2026-11", "USD", {})).toEqual([[...NET_MOVEMENT_CSV_HEADER]]);
  });
  it("a negative amount stays a number in a spreadsheet; a formula-like code is made safe", () => {
    expect(draftCell("-12.00")).toBe("-12.00");
    expect(draftCell(netMovementCsvRows("E", "2026-11", "USD", { "=1+1": "0" })[1][2]).startsWith("\"'=")).toBe(true);
  });
});
