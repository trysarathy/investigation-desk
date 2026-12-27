import { describe, expect, it } from "vitest";
import { BANK_ACCOUNTS_CSV_HEADER, bankAccountsCsvRows } from "../src/lib/clearline/merchant/bank-accounts-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

const at = new Date("2026-12-01T03:04:05.000Z");

describe("Setup > Bank accounts CSV rows (B260)", () => {
  it("the order given (the table's), last four only, the screen's status words, UTC times", () => {
    const rows = bankAccountsCsvRows([
      { entityId: "ENT-US", name: "Operating USD", currency: "USD", last4: "9911", bankName: "Fictional Bank", bic: null, status: "active", createdAt: at, closedAt: null },
      { entityId: "ENT-SG", name: "USD collections", currency: "USD", last4: "0002", bankName: "Fictional Bank", bic: "FICTSGSGXXX", status: "closed", createdAt: at, closedAt: new Date("2026-12-20T00:00:00.000Z") },
      { entityId: "ENT-SG", name: "Operating SGD", currency: "SGD", last4: "0001", bankName: "Fictional Bank", bic: "FICTSGSG", status: "active", createdAt: at, closedAt: null },
    ]);
    expect(rows[0]).toEqual([...BANK_ACCOUNTS_CSV_HEADER]);
    expect(rows.slice(1).map((r) => `${r[0]}/${r[1]}`)).toEqual(["ENT-US/Operating USD", "ENT-SG/USD collections", "ENT-SG/Operating SGD"]);
    expect(rows[3]).toEqual(["ENT-SG", "Operating SGD", "SGD", "0001", "Fictional Bank", "FICTSGSG", "Active", "2026-12-01T03:04:05.000Z", ""]);
    expect(rows[2].slice(6)).toEqual(["Closed", "2026-12-01T03:04:05.000Z", "2026-12-20T00:00:00.000Z"]);
    expect(rows[1][5]).toBe("");
  });
  it("no accounts is the header only; a formula-like name is made safe by the caller", () => {
    expect(bankAccountsCsvRows([])).toEqual([[...BANK_ACCOUNTS_CSV_HEADER]]);
    const [, r] = bankAccountsCsvRows([{ entityId: "E1", name: "=HYPERLINK(\"x\")", currency: "USD", last4: "0001", bankName: "+bank", bic: null, status: "active", createdAt: at, closedAt: null }]);
    const line = r.map(draftCell).join(",");
    expect(line).not.toMatch(/(^|,)"?[=+]/);
  });
});
