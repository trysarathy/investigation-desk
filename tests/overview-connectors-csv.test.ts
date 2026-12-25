import { describe, expect, it } from "vitest";
import { OVERVIEW_CONNECTORS_CSV_HEADER, overviewConnectorsCsvRows } from "../src/lib/clearline/merchant/overview-connectors-csv";
import type { ConnectorRow } from "../src/lib/clearline/merchant/overview";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

const chain: ConnectorRow = { key: "base", source: "Base", type: "Chain", wallets: 2, deposits: null, lastBlock: "#24,118,302", lag: "–", depth: "Final at 1 block (L2 safe)", events: 14, status: "Recorded", tone: "neutral" };
const provider: ConnectorRow = { key: "provider", source: "Provider export", type: "File", wallets: null, deposits: null, lastBlock: "2026-11-24 09:00 UTC", lag: "–", depth: "–", events: null, status: "Received", tone: "ok" };

describe("Overview connectors CSV rows (B165)", () => {
  it("keeps the table's order and words; a count the screen does not have is empty, never 0", () => {
    const rows = overviewConnectorsCsvRows("ENT-SG-01", "2026-11", [chain, provider]);
    expect(rows[0]).toEqual([...OVERVIEW_CONNECTORS_CSV_HEADER]);
    expect(rows.slice(1)).toEqual([
      ["ENT-SG-01", "2026-11", "Base", "Chain", "2", "#24,118,302", "–", "Final at 1 block (L2 safe)", "14", "Recorded"],
      ["ENT-SG-01", "2026-11", "Provider export", "File", "", "2026-11-24 09:00 UTC", "–", "–", "", "Received"],
    ]);
  });
  it("no connectors is the header only", () => {
    expect(overviewConnectorsCsvRows("ENT-SG-01", "2026-11", [])).toEqual([[...OVERVIEW_CONNECTORS_CSV_HEADER]]);
  });
  it("a cell that starts like a formula is made safe, and a comma is quoted, by the caller", () => {
    const [, r] = overviewConnectorsCsvRows("ENT-SG-01", "2026-11", [{ ...chain, source: "=cmd" }]);
    const line = r.map(draftCell).join(",");
    expect(line).not.toMatch(/,=cmd/);
    expect(line).toContain('"#24,118,302"');
  });
});
