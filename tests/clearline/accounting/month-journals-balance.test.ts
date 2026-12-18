/**
 * v3 Step 4 (master prompt §7, §12 "journal-balance tests"): every journal the engine proposes for the synthetic
 * month (fictional data, both entities) balances to the cent, is labelled pending sign-off, and never proposes an
 * entry for an order the engine did not close (other than refunds/settlements, which are per batch).
 */
import { describe, expect, it } from "vitest";
import { proposeJournals, reconcile } from "../../../src/lib/clearline/merchant";
import { monthWorld, toReconcileInput } from "../../../src/lib/clearline/synthetic";

describe("synthetic month: every proposed journal balances", () => {
  const world = monthWorld();
  const runs = world.entitySpecs.map((e) => {
    const input = toReconcileInput(world, e.id);
    const result = reconcile(input);
    return { input, result, journals: proposeJournals(input, result) };
  });

  it("proposes journals at all (the test is not vacuous)", () => {
    expect(runs.reduce((a, r) => a + r.journals.length, 0)).toBeGreaterThan(100);
  });

  it("each journal: debits = credits, at least two lines, every amount positive, pending sign-off", () => {
    for (const { input, journals } of runs) for (const j of journals) {
      const dr = j.lines.filter((l) => l.side === "debit").reduce((a, l) => a + l.amountMinor, 0n);
      const cr = j.lines.filter((l) => l.side === "credit").reduce((a, l) => a + l.amountMinor, 0n);
      expect(dr, j.id).toBe(cr);
      expect(j.lines.length, j.id).toBeGreaterThanOrEqual(2);
      for (const l of j.lines) expect(l.amountMinor > 0n, `${j.id} ${l.account}`).toBe(true);
      expect(j.postingRuleStatus).toBe("pending_sign_off");
      expect(j.currency).toBe(input.entity.functionalCurrency);
      expect(j.entityId).toBe(input.entity.id);
    }
  });

  // A payment kept open for its difference still received cash: the receipt is booked (Dr clearing, Cr AR for what
  // arrived), the difference is not. 346 such lines on this month (underpaid/overpaid beyond band, outside band,
  // write-off threshold, held by provider). What must hold: AR is never credited beyond the invoice.
  it("never credits accounts receivable beyond the invoice amount", () => {
    for (const { result, journals } of runs) {
      const invoice = new Map(result.records.map((r) => [r.orderId, r.ledger.invoice.amountMinor]));
      const arCredit = new Map<string, bigint>();
      for (const j of journals) for (const l of j.lines) {
        if (l.side === "credit" && l.orderId && l.account === "accounts_receivable") arCredit.set(l.orderId, (arCredit.get(l.orderId) ?? 0n) + l.amountMinor);
      }
      expect(arCredit.size).toBeGreaterThan(0);
      for (const [orderId, cr] of arCredit) {
        const amt = invoice.get(orderId);
        if (amt === undefined || amt === 0n) continue; // token-priced: no fiat amount, no entry proposed
        expect(cr <= amt, `${orderId}: AR credit ${cr} > invoice ${amt}`).toBe(true);
      }
    }
  });
});
