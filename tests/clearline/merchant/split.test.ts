import { describe, expect, it } from "vitest";
import { proposeSplit, SPLIT_LIMITS } from "../../../src/lib/clearline/merchant/split";

const inv = (orderId: string, openMinor: bigint) => ({ orderId, openMinor });

describe("proposeSplit: one payment → several invoices of the same customer (bounded subset-sum)", () => {
  it("finds the one combination that sums to the payment exactly", () => {
    const r = proposeSplit(150000n, [inv("INV-1", 100000n), inv("INV-2", 50000n), inv("INV-3", 70000n)], 0n);
    expect(r.status).toBe("unique");
    expect(r.combos).toEqual([{ orderIds: ["INV-1", "INV-2"], sumMinor: 150000n, residualMinor: 0n }]);
    expect(r.sentence).toBe("One combination of 2 invoices (INV-1, INV-2) adds up to this payment, residual 0.00. A person confirms before anything closes.");
  });

  it("accepts a combination within tolerance and reports the signed residual", () => {
    const r = proposeSplit(149880n, [inv("INV-1", 100000n), inv("INV-2", 50000n)], 250n);
    expect(r.status).toBe("unique");
    expect(r.combos[0].residualMinor).toBe(-120n);
  });

  it("two combinations that both fit are ambiguous and listed, never chosen", () => {
    const r = proposeSplit(100000n, [inv("A", 60000n), inv("B", 40000n), inv("C", 70000n), inv("D", 30000n)], 0n);
    expect(r.status).toBe("ambiguous");
    expect(r.combos.map((c) => c.orderIds)).toEqual([["A", "B"], ["C", "D"]]);
    expect(r.sentence).toMatch(/^2 combinations fit this payment/);
  });

  it("no combination: says so", () => {
    const r = proposeSplit(12345n, [inv("A", 100n), inv("B", 200n)], 0n);
    expect(r.status).toBe("none");
    expect(r.combos).toEqual([]);
  });

  it("a single invoice is not a split", () => {
    expect(proposeSplit(100n, [inv("A", 100n)], 0n).status).toBe("none");
  });

  it("too many open invoices: refuses to search rather than guess", () => {
    const many = Array.from({ length: SPLIT_LIMITS.maxOpenInvoices + 1 }, (_, i) => inv(`I${i}`, 100n));
    const r = proposeSplit(200n, many, 0n);
    expect(r.status).toBe("too_many");
    expect(r.sentence).toContain(String(SPLIT_LIMITS.maxOpenInvoices));
  });

  it("is deterministic whatever the input order", () => {
    const a = [inv("A", 60000n), inv("B", 40000n), inv("C", 70000n), inv("D", 30000n)];
    expect(proposeSplit(100000n, a, 0n)).toEqual(proposeSplit(100000n, [...a].reverse(), 0n));
  });

  it("ignores invoices with nothing open", () => {
    const r = proposeSplit(100n, [inv("A", 60n), inv("B", 40n), inv("Z", 0n)], 0n);
    expect(r.combos).toEqual([{ orderIds: ["A", "B"], sumMinor: 100n, residualMinor: 0n }]);
  });

  it("agrees with brute force on 300 seeded random cases (under the combo cap)", () => {
    let seed = 42;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let t = 0; t < 300; t++) {
      const n = 2 + rnd(9);
      const list = Array.from({ length: n }, (_, i) => inv(`I${String(i).padStart(2, "0")}`, BigInt(1 + rnd(50)) * 100n));
      const pay = BigInt(1 + rnd(200)) * 100n;
      const tol = BigInt(rnd(3)) * 100n;
      const brute: string[] = [];
      for (let m = 1; m < 1 << n; m++) {
        const ids = list.filter((_, i) => m & (1 << i));
        if (ids.length < 2 || ids.length > SPLIT_LIMITS.maxInvoicesPerCombo) continue;
        const sum = ids.reduce((a, b) => a + b.openMinor, 0n);
        const d = pay - sum;
        if ((d < 0n ? -d : d) <= tol) brute.push(ids.map((x) => x.orderId).join(","));
      }
      const r = proposeSplit(pay, list, tol);
      const got = r.combos.map((c) => c.orderIds.join(","));
      if (brute.length < SPLIT_LIMITS.maxCombos) expect(got.sort()).toEqual(brute.sort());
      else expect(r.status).toBe("ambiguous");
      for (const c of r.combos) expect(brute).toContain(c.orderIds.join(","));
    }
  });

  it("worst case at the bounds (20 equal invoices, no fit) finishes well under 1 s", () => {
    const list = Array.from({ length: SPLIT_LIMITS.maxOpenInvoices }, (_, i) => inv(`I${String(i).padStart(2, "0")}`, 100n));
    const t0 = performance.now();
    expect(proposeSplit(10_000_000n, list, 0n).status).toBe("none");
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
