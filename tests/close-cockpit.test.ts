import { describe, expect, it } from "vitest";
import { EXCEPTION_TYPES, closeCockpit, exceptionRule, exceptionType, exceptionTypeLabel, groupValueCell, queueRule, typeFilter, type CockpitException, type CockpitRecord } from "../src/lib/clearline/merchant/close-cockpit";
import { RULES } from "../src/lib/clearline/merchant/rules";
import { completenessModel } from "../src/components/ui/completeness";

const rec = (orderId: string, decision: CockpitRecord["decision"], over: Partial<CockpitRecord> = {}): CockpitRecord =>
  ({ orderId, decision, ruleId: "M4.match.no_difference", openBalanceMinor: "0", closedByPerson: false, ...over });
const ex = (id: string, orderId: string | null, ruleId: string | null, ownerRole = "Finance"): CockpitException => ({ id, orderId, ruleId, ownerRole });

describe("closeCockpit: one bucket per invoice", () => {
  it("puts each invoice in exactly one bucket, first rule wins", () => {
    const records = [
      rec("A", "matched"),
      rec("B", "matched_with_difference", { ruleId: "M4.tolerance.within_band" }),
      rec("C", "exception", { ruleId: "M4.tolerance.underpayment_beyond_band", openBalanceMinor: "1240" }),
      rec("D", "suggested_for_review", { ruleId: "M3.provider.transfer_ambiguous", openBalanceMinor: "5000" }),
      rec("E", "exception", { ruleId: "M1.chain.unavailable", openBalanceMinor: "9900" }),
      rec("F", "exception", { ruleId: "M4.tolerance.underpayment_beyond_band", openBalanceMinor: "300", closedByPerson: true }),
      rec("G", "matched", { openBalanceMinor: null }),
      rec("H", "matched_with_difference", { ruleId: "M4.tolerance.underpayment", openBalanceMinor: "70" }),
    ];
    const c = closeCockpit(records, [ex("EX-C", "C", "M4.tolerance.underpayment_beyond_band"), ex("EX-H", "H", "M4.tolerance.underpayment")]);
    expect(c.orderIds).toEqual({ system: ["A", "B"], person: ["F"], open: ["C", "D", "H"], missing: ["E", "G"] });
    expect(c.completeness).toEqual({ matchedBySystem: 2, approvedByPerson: 1, open: 3, missingData: 2 });
    const total = Object.values(c.completeness).reduce((a, b) => a + b, 0);
    expect(total).toBe(records.length);
  });

  it("auto-match rate is matched-by-system over invoices, floored, with its n", () => {
    const records = [rec("A", "matched"), rec("B", "matched"), rec("C", "suggested_for_review")];
    expect(closeCockpit(records, []).autoMatch).toEqual({ matched: 2, n: 3, percent: "66.6%" });
    expect(closeCockpit([], []).autoMatch).toEqual({ matched: 0, n: 0, percent: "–" });
  });

  it("an unidentified receipt with no invoice blocks the close and is not counted in the auto-match n", () => {
    const c = closeCockpit([rec("A", "matched")], [ex("EX-UR-tron-0xabc-0", null, null, "Treasury")]);
    expect(c.completeness.open).toBe(1);
    expect(c.autoMatch.n).toBe(1);
    expect(completenessModel(c.completeness).canClose).toBe(false);
    expect(c.exceptionsByType).toEqual([{ type: "M2.reference.unidentified_receipt", label: "Unidentified receipt", count: 1, valueMinor: "0", valueUnknown: 1, owners: ["Treasury"], ids: ["EX-UR-tron-0xabc-0"], orderIds: [] }]);
  });

  it("all matched reads ready to close", () => {
    const c = closeCockpit([rec("A", "matched"), rec("B", "matched")], []);
    expect(completenessModel(c.completeness).sentence).toBe("Ready to close: all 2 payments are matched.");
  });
});

describe("closeCockpit: exceptions by type and value", () => {
  it("groups by type, sums exact open balances, counts unknown values apart, sorts by count", () => {
    const records = [
      rec("C1", "exception", { ruleId: "M4.tolerance.underpayment_beyond_band", openBalanceMinor: "123456789012345678" }),
      rec("C2", "exception", { ruleId: "M4.tolerance.underpayment_beyond_band", openBalanceMinor: "1" }),
      rec("T", "exception", { ruleId: "M4.tolerance.underpayment_beyond_band", openBalanceMinor: null }),
      rec("W", "exception", { ruleId: "M1.identity.wrong_network", openBalanceMinor: "500" }),
    ];
    const c = closeCockpit(records, [
      ex("EX-C1", "C1", "M4.tolerance.underpayment_beyond_band"), ex("EX-C2", "C2", "M4.tolerance.underpayment_beyond_band", "Sales"),
      ex("EX-T", "T", "M4.tolerance.underpayment_beyond_band"), ex("EX-W", "W", "M1.identity.wrong_network", "Payment Operations"),
    ]);
    expect(c.exceptionsByType.map((g) => [g.label, g.count, g.valueMinor, g.valueUnknown, g.owners.join("+")])).toEqual([
      ["Underpaid beyond policy", 3, "123456789012345679", 1, "Finance+Sales"],
      ["Wrong network", 1, "500", 0, "Payment Operations"],
    ]);
  });

  it("names the type from the id when the exception carries no rule", () => {
    expect(exceptionType(ex("CHAIN-REORG-0123456789abcdef", "A", "M4.match.no_difference"))).toBe("chain.reorg");
    expect(exceptionType(ex("EX-UR-ethereum-0x1-2", null, null))).toBe("M2.reference.unidentified_receipt");
    expect(exceptionType(ex("EX-A", "A", null))).toBe("unknown");
  });

  it("is deterministic: same input, same output, whatever the input order", () => {
    const records = [rec("A", "matched"), rec("B", "exception", { ruleId: "M4.tolerance.overpayment_beyond_band", openBalanceMinor: "-20" })];
    const exs = [ex("EX-B", "B", "M4.tolerance.overpayment_beyond_band"), ex("EX-UR-x", null, null)];
    expect(JSON.stringify(closeCockpit([...records].reverse(), [...exs].reverse()).exceptionsByType)).toBe(JSON.stringify(closeCockpit(records, exs).exceptionsByType));
  });
});

describe("typeFilter: the inbox's filter by type", () => {
  const rows = [{ id: "1", type: "M4.tolerance.underpayment_beyond_band" }, { id: "2", type: "M1.identity.wrong_network" }, { id: "3", type: "M4.tolerance.underpayment_beyond_band" }];
  it("one chip per type, most first, current marked, rows filtered", () => {
    const f = typeFilter(rows, "M1.identity.wrong_network");
    expect(f.chips).toEqual([
      { type: "M4.tolerance.underpayment_beyond_band", label: "Underpaid beyond policy", count: 2, current: false },
      { type: "M1.identity.wrong_network", label: "Wrong network", count: 1, current: true },
    ]);
    expect(f.rows.map((r) => r.id)).toEqual(["2"]);
  });
  it("no type keeps every row; an unknown type filters to nothing and marks no chip", () => {
    expect(typeFilter(rows, null).rows).toHaveLength(3);
    const f = typeFilter(rows, "M9.nope");
    expect(f.rows).toEqual([]);
    expect(f.chips.some((c) => c.current)).toBe(false);
  });
});

describe("v4 M2: every exception type has a plain name", () => {
  /** Rules that only ever match a payment or leave a note on one: no run opens an exception with them (match.ts, reconcile.ts). */
  const NEVER_AN_EXCEPTION = ["M4.match.no_difference", "M4.exact.no_quote_terms", "M4.exact.token_priced", "M4.tolerance.within_band", "M4.tolerance.sender_side_fee", "M4.tolerance.requote_after_expiry",
    "M4.tolerance.rate_difference", "M5.bridge.timing_prior_batch", "M5.bridge.timing_next_batch", "M5.bridge.held_by_provider", "M5.batch.tied_verified", "M5.batch.tied_evidence_separate", "M5.grouping.matched_settlement_unlinked"];
  it("names every rule that can stop a payment, so no rule id reaches the screen, the CSV or the API", () => {
    expect(Object.keys(RULES).filter((r) => exceptionTypeLabel(r) === r)).toEqual([]); // a new rule must be named
    // B214: a closed exception shows the rule its payment matched with later ("M5.batch.tied_verified" in the 60-day
    // demo): those get plain names too, but stay out of the exception types (and so out of the API filter)
    for (const r of NEVER_AN_EXCEPTION) expect(EXCEPTION_TYPES, r).not.toContain(r);
    expect(exceptionTypeLabel("M5.batch.tied_verified")).toBe("Batch ties, bank verified");
    expect(exceptionTypeLabel("M4.tolerance.within_band")).toBe("Difference within policy");
    for (const r of NEVER_AN_EXCEPTION) expect(exceptionTypeLabel(r).length, r).toBeLessThanOrEqual(36);
    expect(exceptionTypeLabel("unknown")).toBe("Not classified");
  });
  it("keeps the names short, and accepts every named type as an API filter", () => {
    for (const t of EXCEPTION_TYPES) expect(exceptionTypeLabel(t).length, t).toBeLessThanOrEqual(36);
    expect(EXCEPTION_TYPES).toContain("M3.window.after_expiry_no_requote");
    expect(exceptionTypeLabel("M3.window.after_expiry_no_requote")).toBe("Late payment");
    expect(exceptionTypeLabel("M2.reference.unattributed")).toBe("Transfer to an unknown address");
  });
});

describe("exceptionRule: a closed exception keeps the type it was raised as (B236)", () => {
  it("uses the stored rule only once the exception is closed", () => {
    expect(exceptionRule("resolved", "M4.tolerance.underpaid", "M4.tolerance.within_band")).toBe("M4.tolerance.underpaid");
    expect(exceptionRule("open", "M4.tolerance.underpaid", "M4.tolerance.within_band")).toBe("M4.tolerance.within_band");
    expect(exceptionRule("in_review", "M4.tolerance.underpaid", null)).toBeNull();
  });
  it("falls back to the payment's current rule when nothing is stored (rows from before drizzle/0146)", () => {
    expect(exceptionRule("resolved", null, "M4.tolerance.within_band")).toBe("M4.tolerance.within_band");
    expect(exceptionRule("resolved", undefined, undefined)).toBeNull();
  });
});

describe("queueRule: a transfer no invoice claims is shown under its own rule (B270)", () => {
  it("an open look-alike-address transfer is a Look-alike address, not Not classified", () => {
    expect(queueRule({ status: "open", orderId: null, exceptionRuleId: "M1.identity.address_poisoning" }, null)).toBe("M1.identity.address_poisoning");
    expect(exceptionTypeLabel(exceptionType({ id: "EX-abc-0", orderId: null, ruleId: queueRule({ status: "open", orderId: null, exceptionRuleId: "M1.identity.address_poisoning" }, null), ownerRole: "Treasury" }))).toBe("Look-alike address");
  });
  it("an invoice's exception is unchanged (B236)", () => {
    expect(queueRule({ status: "open", orderId: "INV-1", exceptionRuleId: "M4.tolerance.underpaid" }, "M4.tolerance.within_band")).toBe("M4.tolerance.within_band");
    expect(queueRule({ status: "in_review", orderId: "INV-1", exceptionRuleId: "M4.tolerance.underpaid" }, null)).toBeNull();
    expect(queueRule({ status: "resolved", orderId: "INV-1", exceptionRuleId: "M4.tolerance.underpaid" }, "M4.tolerance.within_band")).toBe("M4.tolerance.underpaid");
  });
});

describe("B280: the Overview's value cell of one exception type", () => {
  it("says there is no known value when none of the type has one, instead of 0.00 +1 unknown", () => {
    expect(groupValueCell({ count: 1, valueMinor: "0", valueUnknown: 1 })).toEqual({ showAmount: false, note: "no known value" });
    expect(groupValueCell({ count: 3, valueMinor: "0", valueUnknown: 3 })).toEqual({ showAmount: false, note: "no known value" });
  });
  it("shows the known total and how many are left out when only some have a value", () => {
    expect(groupValueCell({ count: 3, valueMinor: "12550", valueUnknown: 1 })).toEqual({ showAmount: true, note: "+ 1 without a known value" });
  });
  it("shows the total alone when every one has a value, a zero total included", () => {
    expect(groupValueCell({ count: 2, valueMinor: "900719925474099312", valueUnknown: 0 })).toEqual({ showAmount: true, note: null });
    expect(groupValueCell({ count: 1, valueMinor: "0", valueUnknown: 0 })).toEqual({ showAmount: true, note: null });
  });
});
