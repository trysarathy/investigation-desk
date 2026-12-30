/**
 * v3 Step 8 (master prompt §3 WOW 4): every exception type has a suggested fix; every fix with journal lines balances;
 * safety alerts never get a one-click fix; an unknown amount never gets journal lines; suspense waits for sign-off.
 */
import { describe, expect, it } from "vitest";
import { EXCEPTION_TYPES } from "../src/lib/clearline/merchant/close-cockpit";
import { SAFETY_TYPES, fixBalances, suggestFix, suggestionLabel } from "../src/lib/clearline/merchant/suggest-fix";

const AMOUNTS = [1n, 1_240n, 32_400n, 999_999_999_999n, null];

describe("suggestFix", () => {
  it("every type, every amount: at least one option, exactly one recommended, Leave open always there, all balanced", () => {
    for (const type of [...EXCEPTION_TYPES, "unknown"]) for (const amountMinor of AMOUNTS) {
      const f = suggestFix({ type, amountMinor, currency: "SGD" });
      expect(f.options.length, type).toBeGreaterThan(0);
      expect(f.options.filter((o) => o.recommended).length, `${type} ${amountMinor}`).toBe(1);
      expect(f.options.some((o) => o.id === "leave_open"), type).toBe(true);
      for (const o of f.options) {
        expect(fixBalances(o), `${type} ${o.id}`).toBe(true);
        expect(o.lines.every((l) => l.amountMinor > 0n), `${type} ${o.id}`).toBe(true);
        if (!o.available) { expect(o.blockedReason).toBeTruthy(); expect(o.recommended).toBe(false); }
      }
    }
  });

  it("safety types: SafetyAlert kind, no journal lines, nothing approvable in one click", () => {
    for (const [type, kind] of Object.entries(SAFETY_TYPES)) {
      const f = suggestFix({ type, amountMinor: 5_000n, currency: "USD" });
      expect(f.safety).toBe(kind);
      expect(f.options.map((o) => o.id)).toEqual(["investigate", "leave_open"]);
      expect(f.options.every((o) => o.lines.length === 0 && o.approval === "none")).toBe(true);
    }
  });

  it("underpaid within policy: shortfall Dr expense / Cr AR for the exact amount, one Approver", () => {
    const o = suggestFix({ type: "M4.tolerance.underpayment", amountMinor: 1_240n, currency: "SGD" }).options[0];
    expect(o).toMatchObject({ id: "record_shortfall", recommended: true, approval: "approver", available: true });
    expect(o.lines).toEqual([
      { side: "debit", account: "payment_shortfall_expense", amountMinor: 1_240n, onApproval: "an Approver approves the shortfall" },
      { side: "credit", account: "accounts_receivable", amountMinor: 1_240n },
    ]);
  });

  it("underpaid beyond policy: ask the customer first; write-off needs two people", () => {
    const f = suggestFix({ type: "M4.tolerance.underpayment_beyond_band", amountMinor: 32_400n, currency: "SGD" });
    expect(f.options.find((o) => o.recommended)?.id).toBe("ask_customer");
    expect(f.options.find((o) => o.id === "write_off")).toMatchObject({ approval: "two_person", available: true });
  });

  it("an amount that needs a rate: journal fixes shown but unavailable, with the reason", () => {
    const w = suggestFix({ type: "M4.tolerance.underpayment", amountMinor: null, currency: "USD" }).options.find((o) => o.id === "record_shortfall")!;
    expect(w).toMatchObject({ available: false, lines: [], recommended: false });
    expect(w.blockedReason).toMatch(/recorded rate/);
  });

  it("overpaid: hold as credit is recommended and adds no entry; refund posts only once the bank shows it", () => {
    const f = suggestFix({ type: "M4.tolerance.overpayment_beyond_band", amountMinor: 14_580n, currency: "SGD" });
    expect(f.options[0]).toMatchObject({ id: "hold_credit", recommended: true, lines: [] });
    const r = f.options.find((o) => o.id === "refund_outside")!;
    expect(r.pendingSignOff).toBe(true);
    expect(r.lines.map((l) => [l.side, l.account, l.amountMinor])).toEqual([["debit", "customer_overpayments", 14_580n], ["credit", "bank", 14_580n]]);
  });

  it("unidentified receipt: assign is recommended; suspense awaits accountant sign-off and cannot be chosen", () => {
    const f = suggestFix({ type: "M2.reference.unidentified_receipt", amountMinor: 50_000n, currency: "USD" });
    expect(f.options[0].id).toBe("assign_invoice");
    expect(f.options.find((o) => o.id === "suspense")).toMatchObject({ available: false, pendingSignOff: true, lines: [] });
  });
});

describe("fixAmountMinor", () => {
  it("overpayment uses the excess, others the open balance, a rate-less amount is null", async () => {
    const { fixAmountMinor } = await import("../src/lib/clearline/merchant/suggest-fix");
    const l = { openBalanceMinor: "32400", customerOverpaymentMinor: "14580" };
    expect(fixAmountMinor("M4.tolerance.overpayment_beyond_band", l, false)).toBe(14_580n);
    expect(fixAmountMinor("M4.tolerance.underpayment", l, false)).toBe(32_400n);
    expect(fixAmountMinor("M4.tolerance.underpayment", { openBalanceMinor: "-5" }, false)).toBe(5n);
    expect(fixAmountMinor("M4.tolerance.underpayment", l, true)).toBeNull();
    expect(fixAmountMinor("M2.reference.unidentified_receipt", null, false)).toBeNull();
  });
});

describe("SuggestedFixPanel", () => {
  it("renders the suggested option, who approves, a balanced preview and the preview-only line while posting is off", async () => {
    const { createElement: h } = await import("react");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { SuggestedFixPanel } = await import("../src/components/merchant/suggested-fix");
    const fix = suggestFix({ type: "M4.tolerance.underpayment", amountMinor: 1_240n, currency: "SGD" });
    const html = renderToStaticMarkup(h(SuggestedFixPanel, { fix, currency: "SGD", decimals: 2, entryDate: null, postingEnabled: false }));
    expect(html).toContain("Record as a payment shortfall</strong> (suggested)");
    expect(html).toContain("Needs an Approver");
    expect(html).toContain("Payment shortfall expense");
    expect(html).toContain("Balanced: debits 12.40 SGD = credits 12.40 SGD.");
    expect(html).toContain("Preview only. Nothing is posted to Xero");
    const safety = renderToStaticMarkup(h(SuggestedFixPanel, { fix: suggestFix({ type: "M1.identity.lookalike_token", amountMinor: 1n, currency: "USD" }), currency: "USD", decimals: 2, entryDate: null, postingEnabled: false }));
    expect(safety).toContain("never offers a one-click fix");
    expect(safety).not.toContain("<table");
  });
});

describe("resolutionNote", () => {
  it("states the fix and its exact journal; a fix without lines states only the fix", async () => {
    const { resolutionNote } = await import("../src/lib/clearline/merchant/suggest-fix");
    const { MERCHANT_ACCOUNTS } = await import("../src/lib/clearline/merchant/journal");
    const name = (a: keyof typeof MERCHANT_ACCOUNTS) => MERCHANT_ACCOUNTS[a];
    const [shortfall] = suggestFix({ type: "M4.tolerance.underpayment", amountMinor: 1_240n, currency: "SGD" }).options;
    expect(resolutionNote(shortfall, "SGD", 2, name)).toBe(
      "Record as a payment shortfall: The short amount is inside your write-off policy: book it to Payment shortfall expense and close the invoice. Journal (proposal, posts only after approval): Dr Payment shortfall expense 12.40 SGD / Cr Accounts receivable 12.40 SGD.");
    expect(resolutionNote(suggestFix({ type: "M4.tolerance.underpayment", amountMinor: 5n, currency: "SGD" }).options[0], "SGD", 2, name)).toContain("0.05 SGD");
    const hold = suggestFix({ type: "M4.tolerance.overpayment", amountMinor: 100n, currency: "USD" }).options[0];
    expect(resolutionNote(hold, "USD", 2, name)).not.toContain("Journal");
    expect(resolutionNote(hold, "USD", 2, name).length).toBeGreaterThanOrEqual(10);
  });
});

describe("suggestionLabel (B293, mockup 05)", () => {
  const rec = (type: string, a: bigint | null) => suggestFix({ type, amountMinor: a, currency: "SGD" }).options.find((o) => o.recommended)!;
  it("names the amount the recommended fix is about", () => {
    expect(suggestionLabel(rec("M4.tolerance.overpayment_beyond_band", 105_617n), "1,056.17 SGD")).toBe("Hold 1,056.17 SGD as customer credit");
    expect(suggestionLabel(rec("M4.tolerance.underpayment_beyond_band", 8_354n), "83.54 SGD")).toBe("Ask the customer for 83.54 SGD");
    expect(suggestionLabel(rec("M4.tolerance.underpayment", 991n), "9.91 SGD")).toBe("Record 9.91 SGD as a payment shortfall");
    expect(suggestionLabel(rec("M4.tolerance.overpayment.duplicate", 140_670n), "1,406.70 SGD")).toBe("Refund the second payment of 1,406.70 SGD");
  });
  it("keeps the plain label with no amount, an unavailable fix, a safety case or another question", () => {
    expect(suggestionLabel(rec("M4.tolerance.overpayment_beyond_band", null), null)).toBe("Hold as customer credit");
    const blocked = suggestFix({ type: "M4.tolerance.underpayment_beyond_band", amountMinor: null, currency: "SGD" }).options.find((o) => o.id === "write_off")!;
    expect(suggestionLabel(blocked, "1.00 SGD")).toBe("Write off");
    expect(suggestionLabel(rec("M1.identity.address_poisoning", 100n), "1.00 SGD")).toBe("Investigate");
    expect(suggestionLabel(rec("M4.partial.balance_link_open", 100n), "1.00 SGD")).toBe("Ask the customer");
    expect(suggestionLabel(rec("M2.reference.unidentified_receipt", 100n), "1.00 SGD")).toBe("Assign to an invoice");
  });
});
