/**
 * v3 Step 7 (WOW 3): every payment's legs map onto the five-node clear line, the same model in the payments table
 * (MiniRail) and on the payment page (EvidenceRail). A provider record is a claim until the chain backs it.
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { railModel } from "../src/components/ui/rail";
import { EvidenceRail, MiniRail } from "../src/components/ui/EvidenceRail";
import { railFromLegs, SETTLEMENT_NOT_TRACKED } from "../src/lib/payments/rail";
import type { Leg, LegName } from "../src/lib/payments/types";

const linked: Leg = { state: "linked", links: [{ recordId: "r1", basis: "instruction_id", detail: "same ID" }] };
const legs = (over: Partial<Record<LegName, Leg>> = {}): Record<LegName, Leg> => ({
  instruction: linked, chain: linked, provider: linked, bank: linked, ledger: linked, ...over,
});
const states = (l: Record<LegName, Leg>) => railFromLegs(l).map((n) => n.state);

describe("railFromLegs", () => {
  it("fully linked: everything proven except settlement, which says it is not tracked yet", () => {
    const r = railFromLegs(legs());
    expect(r.map((n) => n.stage)).toEqual(["invoice", "provider", "chain", "settlement", "bank"]);
    expect(r.map((n) => n.state)).toEqual(["proven", "proven", "proven", "pending", "proven"]);
    expect(r[3].waitingFor).toBe(SETTLEMENT_NOT_TRACKED);
    expect(railModel(r).summary).toBe("Clear line: 4 of 5 steps proven. Settlement batch is pending.");
  });

  it("a provider record without the on-chain transfer is a claim, not proof", () => {
    expect(states(legs({ chain: { state: "missing", suggestions: [] } }))).toEqual(["proven", "claimed", "missing", "pending", "proven"]);
    expect(states(legs({ chain: { state: "unknown", note: "lookup failed" } }))[1]).toBe("claimed");
  });

  it("under review is pending and says it waits for a person, never proven", () => {
    const a = railFromLegs(legs({ bank: { state: "needs_review", reviewId: "REV-1" } }));
    expect(a[4]).toMatchObject({ state: "pending", waitingFor: "a person's review" });
    const b = railFromLegs(legs({ chain: { ...linked, reviewId: "REV-2" } as Leg }));
    expect(b[2].state).toBe("pending");
    expect(b[1].state).toBe("claimed"); // chain not proven, so the provider record stays a claim
  });

  it("a failed chain lookup is pending, not missing; nothing imported says so", () => {
    const r = railFromLegs(legs({ chain: { state: "unknown", note: "x" }, bank: { state: "not_applicable" } }));
    expect(r[2]).toMatchObject({ state: "pending", waitingFor: "a lookup that failed to be retried" });
    expect(r[4]).toMatchObject({ state: "pending", waitingFor: "records of this kind to be imported" });
  });

  it("missing legs break the line in crimson", () => {
    const m = railModel(railFromLegs(legs({ bank: { state: "missing", suggestions: [] } })));
    expect(m.segments[3].style).toBe("break");
    expect(m.summary).toContain("Bank credit is missing.");
  });

  it("the ledger leg is not a proof stage and never changes the rail", () => {
    expect(states(legs({ ledger: { state: "missing", suggestions: [] } }))).toEqual(states(legs()));
  });

  it("renders the same summary in the table rail and the page rail", () => {
    const r = railFromLegs(legs({ chain: { state: "missing", suggestions: [] } }));
    const summary = railModel(r).summary;
    const esc = summary.replace(/'/g, "&#x27;");
    expect(renderToStaticMarkup(h(MiniRail, { nodes: r }))).toContain(esc);
    expect(renderToStaticMarkup(h(EvidenceRail, { nodes: r }))).toContain(esc);
  });
});
