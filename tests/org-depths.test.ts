/** v4 (B134): an organisation's own confirmation depth only ever raises a network's minimum. Pure. */
import { describe, expect, it } from "vitest";
import { depthProblem, withOrgDepths } from "../src/lib/clearline/merchant/org-depths";

const rows = [
  { network: "ethereum", confirmationsRequired: 12, enabled: true },
  { network: "arbitrum-one", confirmationsRequired: 64, enabled: false },
  { network: "tron", confirmationsRequired: 19, enabled: true },
];

describe("withOrgDepths", () => {
  it("raises a network to the organisation's depth and leaves the others", () => {
    const r = withOrgDepths(rows, [{ network: "ethereum", confirmationsRequired: 40 }]);
    expect(r.map((x) => x.confirmationsRequired)).toEqual([40, 64, 19]);
    expect(r[0].enabled).toBe(true);
  });
  it("never lowers a network, even from a stale row below today's minimum", () => {
    expect(withOrgDepths(rows, [{ network: "tron", confirmationsRequired: 5 }])[2].confirmationsRequired).toBe(19);
  });
  it("matches arbitrum_one and arbitrum-one as one network", () => {
    expect(withOrgDepths(rows, [{ network: "arbitrum_one", confirmationsRequired: 100 }])[1].confirmationsRequired).toBe(100);
  });
  it("does not change the input", () => {
    withOrgDepths(rows, [{ network: "ethereum", confirmationsRequired: 40 }]);
    expect(rows[0].confirmationsRequired).toBe(12);
  });
});

describe("depthProblem", () => {
  it("accepts the minimum and anything above it up to 10,000", () => {
    expect(depthProblem(12, 12)).toBeNull();
    expect(depthProblem(10_000, 12)).toBeNull();
  });
  it("says in plain words why a depth is refused", () => {
    expect(depthProblem(11, 12)).toMatch(/at least 12 blocks/);
    expect(depthProblem(10_001, 12)).toMatch(/At most 10,000/);
    expect(depthProblem(12.5, 12)).toMatch(/whole number/);
    expect(depthProblem("40", 12)).toMatch(/whole number/);
  });
});
