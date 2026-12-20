import { describe, expect, it } from "vitest";
import { railFromMatch, type MerchantRailInput } from "@/lib/clearline/merchant/rail";
import { railModel } from "@/components/ui/rail";

const full: MerchantRailInput = { transfers: 1, pendingTransfers: 0, providerRecords: 1, bank: { status: "in_batch", batchTied: true, bankLineIds: ["BL-1"], settled: true } };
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
    expect(railFromMatch({ ...full, bank: { status: "not_in_batch", batchTied: false, bankLineIds: [], settled: false } })[4].waitingFor).toBe("a bank statement line");
  });
  it("renders through the shared rail model (same words as /payments)", () => {
    expect(railModel(railFromMatch(full)).summary).toBeTruthy();
  });
});
