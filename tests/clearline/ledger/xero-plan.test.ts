/**
 * feat/xero-part2: one approved journal → Xero Payments + at most one posted manual journal (docs/POSTING_RULES.md
 * §0.9). For every §0.4 case (SGD 1,000.00 invoice INV-2001, fictional): what is sent, and that Xero's own booking of
 * the payments (Dr Clearing / Cr Receivable) plus the manual journal equals the approved journal account by account.
 */
import { describe, expect, it } from "vitest";
import { planXeroPosting, PlanRefused, type PlanLine, type XeroPlan } from "@/lib/accounting/post/xero-plan";

const dr = (account: string, amountMinor: bigint, orderId?: string): PlanLine => ({ side: "debit", account, amountMinor, orderId });
const cr = (account: string, amountMinor: bigint, orderId?: string): PlanLine => ({ side: "credit", account, amountMinor, orderId });

/** What Xero ends up holding per account: each payment books Dr clearing / Cr receivable; the journal its lines. */
function booked(plan: XeroPlan): Map<string, bigint> {
  const m = new Map<string, bigint>();
  const add = (a: string, v: bigint) => m.set(a, (m.get(a) ?? 0n) + v);
  for (const p of plan.payments) { add("provider_clearing", p.amountMinor); add("accounts_receivable", -p.amountMinor); }
  for (const l of plan.journal ?? []) add(l.account, l.signedMinor);
  return new Map([...m].filter(([, v]) => v !== 0n));
}
function approved(lines: PlanLine[]): Map<string, bigint> {
  const m = new Map<string, bigint>();
  for (const l of lines) m.set(l.account, (m.get(l.account) ?? 0n) + (l.side === "debit" ? l.amountMinor : -l.amountMinor));
  return new Map([...m].filter(([, v]) => v !== 0n));
}
const sum = (plan: XeroPlan) => (plan.journal ?? []).reduce((s, l) => s + l.signedMinor, 0n);

describe("planXeroPosting: the approved cases", () => {
  it("1. full payment: one payment of 1,000.00 to INV-2001 from clearing, no manual journal", () => {
    const lines = [dr("provider_clearing", 100000n, "INV-2001"), cr("accounts_receivable", 100000n, "INV-2001")];
    const p = planXeroPosting({ journalId: "JP-CONF-P1", lines });
    expect(p.payments).toEqual([{ orderId: "INV-2001", amountMinor: 100000n }]);
    expect(p.journal).toBeNull();
    expect(p.accounts).toEqual(["provider_clearing"]);
    expect(booked(p)).toEqual(approved(lines));
  });

  it("2. part payment (Q1): a payment of 400.00; the invoice stays open in Xero for 600.00", () => {
    const lines = [dr("provider_clearing", 40000n, "INV-2001"), cr("accounts_receivable", 40000n, "INV-2001")];
    const p = planXeroPosting({ journalId: "JP-CONF-P2", lines });
    expect(p.payments).toEqual([{ orderId: "INV-2001", amountMinor: 40000n }]);
    expect(p.journal).toBeNull();
    expect(booked(p)).toEqual(approved(lines));
  });

  it("3. overpayment: payment 1,000.00, then Dr Clearing 5.00 / Cr Customer overpayments 5.00", () => {
    const lines = [dr("provider_clearing", 100500n, "INV-2001"), cr("accounts_receivable", 100000n, "INV-2001"), cr("customer_overpayments", 500n, "INV-2001")];
    const p = planXeroPosting({ journalId: "JP-CONF-P3", lines });
    expect(p.payments).toEqual([{ orderId: "INV-2001", amountMinor: 100000n }]);
    expect(p.journal).toEqual([{ account: "provider_clearing", signedMinor: 500n }, { account: "customer_overpayments", signedMinor: -500n }]);
    expect(sum(p)).toBe(0n);
    expect(booked(p)).toEqual(approved(lines));
  });

  it("4. underpayment written off (Q2: its own account): payment 1,000.00, then Dr Underpayment write-off 1.50 / Cr Clearing 1.50", () => {
    const lines = [dr("provider_clearing", 99850n, "INV-2001"), dr("payment_shortfall_expense", 150n, "INV-2001"), cr("accounts_receivable", 100000n, "INV-2001")];
    const p = planXeroPosting({ journalId: "JP-CONF-P4", lines });
    expect(p.payments).toEqual([{ orderId: "INV-2001", amountMinor: 100000n }]);
    expect(p.journal).toEqual([{ account: "provider_clearing", signedMinor: -150n }, { account: "payment_shortfall_expense", signedMinor: 150n }]);
    expect(booked(p)).toEqual(approved(lines));
  });

  it("5. provider fees at settlement: no payment, one manual journal Dr Bank 990 / Dr Fees 10 / Cr Clearing 1,000", () => {
    const lines = [dr("bank", 99000n), dr("payment_processing_fees", 1000n), cr("provider_clearing", 100000n)];
    const p = planXeroPosting({ journalId: "JP-SETL-B1", lines });
    expect(p.payments).toEqual([]);
    expect(p.journal).toEqual([{ account: "bank", signedMinor: 99000n }, { account: "payment_processing_fees", signedMinor: 1000n }, { account: "provider_clearing", signedMinor: -100000n }]);
    expect(p.accounts).toEqual(["bank", "payment_processing_fees", "provider_clearing"]);
    expect(booked(p)).toEqual(approved(lines));
  });

  it("7. rounding (Q6, the org's own account): payment 1,000.00, then Dr Rounding 0.01 / Cr Clearing 0.01", () => {
    const lines = [dr("provider_clearing", 99999n, "INV-2001"), dr("rounding", 1n, "INV-2001"), cr("accounts_receivable", 100000n, "INV-2001")];
    const p = planXeroPosting({ journalId: "JP-CONF-P7", lines });
    expect(p.journal).toEqual([{ account: "provider_clearing", signedMinor: -1n }, { account: "rounding", signedMinor: 1n }]);
    expect(booked(p)).toEqual(approved(lines));
  });

  it("8. refund netted in a settlement: manual journal Dr Sales refunds / Cr Clearing", () => {
    const lines = [dr("sales_refunds", 121500n), cr("provider_clearing", 121500n)];
    const p = planXeroPosting({ journalId: "JP-RFND-B1", lines });
    expect(p.payments).toEqual([]);
    expect(p.journal).toEqual([{ account: "sales_refunds", signedMinor: 121500n }, { account: "provider_clearing", signedMinor: -121500n }]);
  });
});

describe("planXeroPosting: split payments", () => {
  // one provider payment of 1,500.00; the engine saw INV-2001 (1,000.00) + 500.00 excess; two people approved the split
  const lines = [dr("provider_clearing", 150000n, "INV-2001"), cr("accounts_receivable", 100000n, "INV-2001"), cr("customer_overpayments", 50000n, "INV-2001")];

  it("an approved split posts one payment per invoice and no overpayment journal", () => {
    const p = planXeroPosting({ journalId: "JP-CONF-P9", lines, split: [{ orderId: "INV-2001", amountMinor: 100000n }, { orderId: "INV-2002", amountMinor: 50000n }] });
    expect(p.payments).toEqual([{ orderId: "INV-2001", amountMinor: 100000n }, { orderId: "INV-2002", amountMinor: 50000n }]);
    expect(p.journal).toBeNull();
    // Xero holds Dr Clearing 1,500 / Cr Receivable 1,500 (two invoices): the overpayment liability became the second invoice
    expect(booked(p)).toEqual(new Map([["provider_clearing", 150000n], ["accounts_receivable", -150000n]]));
  });

  it("a split with a write-off still posts the write-off journal", () => {
    const wl = [dr("provider_clearing", 149850n, "INV-2001"), dr("payment_shortfall_expense", 150n, "INV-2001"), cr("accounts_receivable", 150000n, "INV-2001")];
    const p = planXeroPosting({ journalId: "JP-CONF-P10", lines: wl, split: [{ orderId: "INV-2001", amountMinor: 100000n }, { orderId: "INV-2002", amountMinor: 50000n }] });
    expect(p.payments.map((x) => x.amountMinor)).toEqual([100000n, 50000n]);
    expect(p.journal).toEqual([{ account: "provider_clearing", signedMinor: -150n }, { account: "payment_shortfall_expense", signedMinor: 150n }]);
  });

  it("a split that does not add up to the payment is refused", () => {
    expect(() => planXeroPosting({ journalId: "JP-CONF-P9", lines, split: [{ orderId: "INV-2001", amountMinor: 100000n }, { orderId: "INV-2002", amountMinor: 40000n }] }))
      .toThrow(expect.objectContaining({ code: "SPLIT_MISMATCH" }));
  });
});

describe("planXeroPosting: refusals", () => {
  it("an unbalanced journal, a debit to receivable, a receivable line without an invoice, an empty journal", () => {
    const bad: [PlanLine[], string][] = [
      [[dr("provider_clearing", 100n, "I"), cr("accounts_receivable", 99n, "I")], "JOURNAL_UNBALANCED"],
      [[dr("accounts_receivable", 100n, "I"), cr("provider_clearing", 100n)], "RECEIVABLE_DEBIT"],
      [[dr("provider_clearing", 100n), cr("accounts_receivable", 100n)], "RECEIVABLE_NO_INVOICE"],
      [[], "JOURNAL_EMPTY"],
      [[dr("bank", 0n), cr("provider_clearing", 0n)], "JOURNAL_INVALID"],
    ];
    for (const [lines, code] of bad) {
      let err: unknown;
      try { planXeroPosting({ journalId: "J", lines }); } catch (e) { err = e; }
      expect(err, code).toBeInstanceOf(PlanRefused);
      expect((err as PlanRefused).code).toBe(code);
    }
  });

  it("exact amounts far beyond a double's integer range stay exact (bigint)", () => {
    const big = 123456789012345678901n;
    const p = planXeroPosting({ journalId: "J", lines: [dr("provider_clearing", big + 7n, "I"), cr("accounts_receivable", big, "I"), cr("customer_overpayments", 7n, "I")] });
    expect(p.payments[0].amountMinor).toBe(big);
    expect(p.journal).toEqual([{ account: "provider_clearing", signedMinor: 7n }, { account: "customer_overpayments", signedMinor: -7n }]);
  });
});
