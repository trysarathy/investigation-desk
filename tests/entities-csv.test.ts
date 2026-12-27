import { describe, expect, it } from "vitest";
import { ENTITIES_CSV_HEADER, entitiesCsvRows } from "../src/lib/clearline/merchant/entities-csv";
import { gmtOffset, LEDGER_LABEL } from "../src/server/settings-view";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

const words = { ledger: (k: string) => LEDGER_LABEL[k] ?? k, offset: gmtOffset };

describe("Settings > Entities CSV rows (B250)", () => {
  it("the table's order and words, the offset in minutes too, the months counted with the first and last", () => {
    const rows = entitiesCsvRows([
      { id: "ENT-SG-01", name: "Straits Demo Pte Ltd", currency: "SGD", ledger: "xero", timezone: "Asia/Singapore", utcOffsetMinutes: 480, months: ["2026-11", "2026-10"] },
      { id: "ENT-IN-01", name: "Kolam Demo Pvt Ltd", currency: "INR", ledger: "quickbooks", timezone: "Asia/Kolkata", utcOffsetMinutes: 330, months: [] },
    ], words);
    expect(rows[0]).toEqual([...ENTITIES_CSV_HEADER]);
    expect(rows[1]).toEqual(["ENT-SG-01", "Straits Demo Pte Ltd", "SGD", "Xero", "00:00 GMT+8", "480", "Asia/Singapore", "2", "2026-10", "2026-11"]);
    expect(rows[2]).toEqual(["ENT-IN-01", "Kolam Demo Pvt Ltd", "INR", "QuickBooks Online", "00:00 GMT+5:30", "330", "Asia/Kolkata", "0", "", ""]);
  });
  it("no entities is the header only; an unknown ledger keeps its key; a formula-like name is made safe by the caller", () => {
    expect(entitiesCsvRows([], words)).toEqual([[...ENTITIES_CSV_HEADER]]);
    const [, r] = entitiesCsvRows([{ id: "E1", name: "=cmd()", currency: "USD", ledger: "netsuite", timezone: "UTC", utcOffsetMinutes: 0, months: ["2026-12"] }], words);
    expect(r.slice(3, 5)).toEqual(["netsuite", "00:00 GMT"]);
    expect(r.map(draftCell).join(",")).not.toMatch(/,=cmd/);
  });
});
