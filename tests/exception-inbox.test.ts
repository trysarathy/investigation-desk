import { describe, expect, it } from "vitest";
import { causeOf, displayIds, groupByCause, type InboxItem } from "../src/lib/clearline/exception-inbox";
import { SHORTCUTS } from "../src/components/ui/logic";

const row = (id: string, ruleId: string | null, openedAt: string, over: Partial<InboxItem> = {}): InboxItem =>
  ({ id, orderId: id.replace("EX-", ""), ownerRole: "Payment Operations", ownerName: null, openedAt, nextStep: `Step for ${id}`, ruleId, reason: "A reason.", ...over });

describe("exception inbox display helpers", () => {
  it("numbers exceptions EX-YYMM-NNNNN per opening month, by opening time then stored id", () => {
    const ids = displayIds([
      { id: "b9f3c2", openedAt: "2026-11-09T01:00:00.000Z" },
      { id: "a1e7d0", openedAt: "2026-11-09T01:00:00.000Z" },
      { id: "0c44aa", openedAt: "2026-10-31T23:59:59.000Z" },
      { id: "77dd01", openedAt: "2026-12-01T00:00:00.000Z" },
    ]);
    expect(Object.fromEntries(ids)).toEqual({ "0c44aa": "EX-2610-00001", a1e7d0: "EX-2611-00001", b9f3c2: "EX-2611-00002", "77dd01": "EX-2612-00001" });
  });
  it("keeps a number when other exceptions are added later or listed in another order", () => {
    const base = [{ id: "x1", openedAt: "2026-11-02T00:00:00.000Z" }, { id: "x2", openedAt: "2026-11-03T00:00:00.000Z" }];
    const later = [{ id: "x3", openedAt: "2026-11-20T00:00:00.000Z" }, ...base].reverse();
    expect(displayIds(later).get("x2")).toBe(displayIds(base).get("x2"));
  });
  it("names the cause in plain English, never the rule id", () => {
    expect(causeOf({ id: "EX-1", ruleId: "M4.tolerance.underpayment_beyond_band", reason: "" }).label).toBe("Customer paid short");
    expect(causeOf({ id: "EX-2", ruleId: "M5.batch.not_tied", reason: "" }).label).toBe("Settlement does not match the bank");
    expect(causeOf({ id: "CHAIN-REORG-ab", ruleId: null, reason: "Chain reorganisation: …" }).label).toBe("Blockchain data is unclear");
    expect(causeOf({ id: "EX-3", ruleId: "M3.something.new", reason: "" }).label).toBe("Provider record does not line up");
    expect(causeOf({ id: "EX-4", ruleId: null, reason: "Something else" }).label).toBe("Other exceptions");
    for (const r of ["M1.identity.lookalike_token", "M2.reference.no_chain_transfer", "M3.batch.held_by_provider"]) expect(causeOf({ id: "x", ruleId: r, reason: "" }).label).not.toMatch(/M\d\./);
  });
  it("groups by cause, largest group first, rows oldest first, with teams, assignment and a shared next step", () => {
    const groups = groupByCause([
      row("EX-A", "M4.tolerance.overpayment_beyond_band", "2026-11-01T00:00:00.000Z"),
      row("EX-B", "M5.batch.not_tied", "2026-11-20T00:00:00.000Z", { nextStep: "Find the gap." }),
      row("EX-C", "M5.batch.not_tied", "2026-11-10T00:00:00.000Z", { nextStep: "Find the gap.", ownerName: "Ravi (fictional)" }),
      row("EX-D", "M3.batch.held_by_provider", "2026-11-05T00:00:00.000Z", { ownerRole: "Treasury", orderId: null }),
    ]);
    expect(groups.map((g) => [g.cause.label, g.rows.length])).toEqual([["Settlement does not match the bank", 2], ["Customer paid too much", 1], ["Payment held by the provider", 1]]);
    expect(groups[0].rows.map((r) => r.id)).toEqual(["EX-C", "EX-B"]);
    expect(groups[0]).toMatchObject({ oldest: "2026-11-10T00:00:00.000Z", assigned: 1, nextStep: "Find the gap.", noun: "payment", teams: ["Payment Operations"] });
    expect(groups[2]).toMatchObject({ noun: "exception", teams: ["Treasury"], assigned: 0 });
  });
  it("lists the group shortcut in the shortcut sheet", () => {
    expect(SHORTCUTS.find((s) => s.keys[0] === "o")?.does).toMatch(/group/i);
  });
});
