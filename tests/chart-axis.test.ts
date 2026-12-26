import { describe, expect, it } from "vitest";
import { dayTicks, niceTicks, tickLabel } from "@/lib/clearline/merchant/chart-axis";

describe("Received by chain scale (mockup 01, B220)", () => {
  it("reaches the largest day in four round steps", () => {
    expect(niceTicks(187_000)).toEqual([0, 50_000, 100_000, 150_000, 200_000]);
    expect(niceTicks(200_000)).toEqual([0, 50_000, 100_000, 150_000, 200_000]);
    expect(niceTicks(200_001)).toEqual([0, 100_000, 200_000, 300_000, 400_000]);
    expect(niceTicks(9_000)).toEqual([0, 2_500, 5_000, 7_500, 10_000]);
    expect(niceTicks(3.2)).toEqual([0, 1, 2, 3, 4]);
    expect(niceTicks(0.3)).toEqual([0, 0.1, 0.2, 0.3, 0.4]);
  });
  it("says nothing on a month with no transfers", () => {
    expect(niceTicks(0)).toEqual([0]);
    expect(niceTicks(Number.NaN)).toEqual([0]);
  });
  it("labels the steps in short words", () => {
    expect([0, 750, 2_500, 50_000, 1_500_000, 2e9].map(tickLabel)).toEqual(["0", "750", "2.5k", "50k", "1.5M", "2B"]);
    expect(tickLabel(0.1)).toBe("0.1");
  });
  it("names every fifth day from the 1st", () => {
    const days = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
    expect(dayTicks(days).map((t) => t.label)).toEqual(["1 Nov", "6 Nov", "11 Nov", "16 Nov", "21 Nov", "26 Nov"]);
    expect(dayTicks(days).map((t) => t.index)).toEqual([0, 5, 10, 15, 20, 25]);
    expect(dayTicks([])).toEqual([]);
  });
});
