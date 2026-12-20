import { describe, expect, it } from "vitest";
import { railFromMatch, railInputOfParts, type MerchantRailInput } from "@/lib/clearline/merchant/rail";
import { railModel } from "@/components/ui/rail";

const full: MerchantRailInput = { transfers: 1, pendingTransfers: 0, providerRecords: 1, bank: { status: "in_batch", batchTied: true, hasBankLine: true, settled: true } };
const states = (m: MerchantRailInput) => railFromMatch(m).map((n) => n.state);

describe("railFromMatch (merchant engine clear line)", () => {
  it("a settled payment is proven end to end", () => {
    expect(states(full)).toEqual(["proven", "proven", "proven", "proven", "proven"]);
  });
  it("a provider record without an on-chain transfer is a claim, and the missing transfer is a break", () => {
    expect(states({ ...full, transfers: 0 }).slice(1, 3)).toEqual(["claimed", "missing"]);
  });
  it("a transfer not final yet is pending, never proven", () => {
    const r = railFromMatch({ ...full, transfers: 0, pendingTransfers: 1 });
    expect(r[2]).toEqual({ stage: "chain", state: "pending", waitingFor: "the on-chain transfer to be final" });
  });
  it("an untied, held or proposed batch is pending and says why", () => {
    expect(railFromMatch({ ...full, bank: { ...full.bank, batchTied: false, settled: false } })[3].waitingFor).toMatch(/tie to the cent/);
    expect(railFromMatch({ ...full, bank: { ...full.bank, status: "held_by_provider", settled: false } })[3].waitingFor).toMatch(/held/);
    expect(railFromMatch({ ...full, bank: { ...full.bank, status: "proposed_grouping", settled: false } })[3].waitingFor).toMatch(/grouping/);
  });
  it("a bank line not yet confirmed is pending; no bank line says so", () => {
    expect(railFromMatch({ ...full, bank: { ...full.bank, settled: false } })[4].waitingFor).toMatch(/second person/);
    expect(railFromMatch({ ...full, bank: { status: "not_in_batch", batchTied: false, hasBankLine: false, settled: false } })[4].waitingFor).toBe("a bank statement line");
  });
  it("reads the table's parts summary the same way as the stored record", () => {
    const parts = { chain: { transfers: 0, pending: 1 }, provider: { records: 1 }, bank: { status: "held_by_provider", tied: false, imported: false, settled: false } };
    expect(railFromMatch(railInputOfParts(parts)).map((n) => n.state)).toEqual(["proven", "claimed", "pending", "pending", "pending"]);
    expect(railFromMatch(railInputOfParts(parts))[3].waitingFor).toMatch(/held/);
  });
  it("an unknown bank status reads as not in a batch yet", () => {
    expect(railFromMatch({ ...full, bank: { status: "something_new", batchTied: false, hasBankLine: false, settled: false } })[3].waitingFor).toBe("a settlement batch");
  });
  it("renders through the shared rail model (same words as /payments)", () => {
    expect(railModel(railFromMatch(full)).summary).toBeTruthy();
  });
});
