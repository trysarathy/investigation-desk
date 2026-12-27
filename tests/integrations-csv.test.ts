import { describe, expect, it } from "vitest";
import { INTEGRATION_LEDGERS_CSV_HEADER, INTEGRATION_SOURCES_CSV_HEADER, integrationLedgersCsvRows, integrationSourcesCsvRows } from "../src/lib/clearline/merchant/integrations-csv";
import { NETSUITE_ROW, type LedgerRow } from "../src/lib/clearline/merchant/integrations-view";
import type { ConnectorRow } from "../src/lib/clearline/merchant/overview";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

const chain: ConnectorRow = { key: "base", source: "Base", type: "Chain", wallets: 2, deposits: null, lastBlock: "#24,118,302", lag: "–", depth: "Final at 1 block (L2 safe)", events: 14, status: "Recorded", tone: "neutral" };
const file: ConnectorRow = { key: "provider", source: "Provider export", type: "File", wallets: null, deposits: null, lastBlock: "2026-11-24 09:00 UTC", lag: "–", depth: "–", events: null, status: "Received", tone: "ok" };
const xero: LedgerRow = { provider: "xero", name: "Xero", status: "Connected", tone: "ok", organisation: "Straits Demo Pte Ltd", at: "2026-12-01T02:00:00.000Z", note: "Reads invoices; posting is off." };

describe("Integrations CSV rows (B251)", () => {
  it("Data sources: the table's order and words; a wallet count the screen does not have is empty, never 0", () => {
    expect(integrationSourcesCsvRows([chain, file])).toEqual([
      [...INTEGRATION_SOURCES_CSV_HEADER],
      ["Base", "Chain", "2", "#24,118,302", "–", "Final at 1 block (L2 safe)", "Recorded"],
      ["Provider export", "File", "", "2026-11-24 09:00 UTC", "–", "–", "Received"],
    ]);
  });
  it("Accounting systems: NetSuite stays 'Not built yet' with empty organisation and time", () => {
    expect(integrationLedgersCsvRows([xero, NETSUITE_ROW])).toEqual([
      [...INTEGRATION_LEDGERS_CSV_HEADER],
      ["Xero", "Connected", "Straits Demo Pte Ltd", "2026-12-01T02:00:00.000Z", "Reads invoices; posting is off."],
      ["NetSuite", "Not built yet", "", "", NETSUITE_ROW.note],
    ]);
  });
  it("no rows is the header only; a formula-like cell is made safe and a comma quoted by the caller", () => {
    expect(integrationSourcesCsvRows([])).toEqual([[...INTEGRATION_SOURCES_CSV_HEADER]]);
    const [, r] = integrationSourcesCsvRows([{ ...chain, source: "=cmd" }]);
    const line = r.map(draftCell).join(",");
    expect(line).not.toMatch(/^=cmd/);
    expect(line).toContain('"#24,118,302"');
  });
});
