/**
 * docs/POSTING_RULES.md §0: the Xero Manual Journal import file. Approved reconciliations only; every journal in the
 * file balances (debits = credits, exactly, in minor units); dates are never moved; locked periods are left out.
 * Fictional values only.
 */
import { describe, expect, it } from "vitest";
import { POSTING_ACCOUNTS, XERO_HEADERS, xeroExportable, xeroManualJournalCsv, type DraftJournal } from "@/lib/clearline/exports/journal-drafts";
import { MERCHANT_ACCOUNTS } from "@/lib/clearline/merchant/journal";

type L = DraftJournal["lines"][number];
const dr = (account: string, amountMinor: string): L => ({ side: "debit", account, amountMinor });
const cr = (account: string, amountMinor: string): L => ({ side: "credit", account, amountMinor });
const J = (id: string, pattern: string, lines: L[], extra: Partial<DraftJournal> = {}): DraftJournal =>
  ({ id, pattern, status: "proposed", postingRuleStatus: "pending_sign_off", entryDate: "2026-11-24", memo: `${id} (fictional)`, lines, approval: { approved: true }, ...extra });

// The §0.4 worked cases, as the engine's accounts (INV-2001, SGD 1,000.00 unless stated)
const CASES: DraftJournal[] = [
  J("JP-FULL", "provider_confirmation", [dr("provider_clearing", "100000"), cr("accounts_receivable", "100000")]),
  J("JP-PART", "provider_confirmation", [dr("provider_clearing", "40000"), cr("accounts_receivable", "40000")]),
  J("JP-OVER", "provider_confirmation", [dr("provider_clearing", "100500"), cr("accounts_receivable", "100000"), cr("customer_overpayments", "500")]),
  J("JP-UNDER", "provider_confirmation", [dr("provider_clearing", "99850"), dr("payment_shortfall_expense", "150"), cr("accounts_receivable", "100000")]),
  J("JP-FEES", "settlement", [dr("bank", "99000"), dr("payment_processing_fees", "1000"), cr("provider_clearing", "100000")]),
  J("JP-FX", "settlement", [dr("bank", "134640"), dr("payment_processing_fees", "1360"), cr("provider_clearing", "135000"), cr("unrealised_fx", "1000")]),
  J("JP-ROUND", "provider_confirmation", [dr("provider_clearing", "99999"), dr("rounding", "1"), cr("accounts_receivable", "100000")]),
  J("JP-RFND", "refund", [dr("sales_refunds", "121500"), cr("provider_clearing", "121500")]),
];

/** Parse the file back: journals grouped by narration + date, as Xero groups them on import. */
function parse(body: string) {
  const [head, ...rows] = body.trim().split("\r\n");
  const split = (r: string) => (r.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).slice(0, -1).map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"'));
  const byJournal = new Map<string, { code: string; amount: string }[]>();
  for (const r of rows) {
    const c = split(r);
    const k = `${c[0]}|${c[1]}`;
    byJournal.set(k, [...(byJournal.get(k) ?? []), { code: c[3], amount: c[5] }]);
  }
  return { head: split(head), byJournal };
}
const minor = (a: string) => BigInt(a.replace(".", ""));

describe("Xero Manual Journal file (docs/POSTING_RULES.md §0)", () => {
  it("uses Xero's import headers", () => {
    expect(parse(xeroManualJournalCsv(CASES, "SGD").body).head).toEqual(XERO_HEADERS);
  });

  it("every journal in the file balances: the debits equal the credits, to the cent", () => {
    const x = xeroManualJournalCsv(CASES, "SGD");
    const { byJournal } = parse(x.body);
    expect(x.journals).toBe(CASES.length);
    expect(byJournal.size).toBe(CASES.length);
    for (const [k, lines] of byJournal) {
      const debits = lines.filter((l) => !l.amount.startsWith("-")).reduce((s, l) => s + minor(l.amount), 0n);
      const credits = lines.filter((l) => l.amount.startsWith("-")).reduce((s, l) => s - minor(l.amount), 0n);
      expect(debits, k).toBe(credits);
      expect(debits, k).toBeGreaterThan(0n);
    }
  });

  it("each case posts to the posting-rule accounts", () => {
    const { byJournal } = parse(xeroManualJournalCsv(CASES, "SGD").body);
    const codes = (id: string) => [...byJournal].find(([k]) => k.includes(`| ${id} |`))![1].map((l) => `${l.code} ${l.amount}`);
    expect(codes("JP-FULL")).toEqual(["STABLECOIN_CLEARING 1000.00", "ACCOUNTS_RECEIVABLE -1000.00"]);
    expect(codes("JP-OVER")).toEqual(["STABLECOIN_CLEARING 1005.00", "ACCOUNTS_RECEIVABLE -1000.00", "CUSTOMER_OVERPAYMENTS -5.00"]);
    expect(codes("JP-UNDER")).toEqual(["STABLECOIN_CLEARING 998.50", "UNDERPAYMENT_WRITE_OFF 1.50", "ACCOUNTS_RECEIVABLE -1000.00"]);
    expect(codes("JP-FEES")).toEqual(["BANK 990.00", "PROVIDER_FEES 10.00", "STABLECOIN_CLEARING -1000.00"]);
    expect(codes("JP-FX")).toEqual(["BANK 1346.40", "PROVIDER_FEES 13.60", "STABLECOIN_CLEARING -1350.00", "FX_GAIN_LOSS -10.00"]);
    expect(codes("JP-ROUND")).toEqual(["STABLECOIN_CLEARING 999.99", "ROUNDING 0.01", "ACCOUNTS_RECEIVABLE -1000.00"]);
    expect(codes("JP-RFND")).toEqual(["SALES_REFUNDS 1215.00", "STABLECOIN_CLEARING -1215.00"]);
  });

  it("every account the engine can use has a posting-rule account", () => {
    for (const k of Object.keys(MERCHANT_ACCOUNTS)) expect(POSTING_ACCOUNTS[k], k).toBeDefined();
  });

  it("approved reconciliations only; the reason for each one left out is given", () => {
    const r = xeroExportable([...CASES, J("JP-OPEN", "provider_confirmation", CASES[0].lines, { approval: { approved: false, reason: "payment INV-9 has an open exception" } }),
      J("JP-NOFLAG", "provider_confirmation", CASES[0].lines, { approval: undefined }),
      J("JP-SUP", "provider_confirmation", CASES[0].lines, { status: "superseded" }), J("JP-EXP", "provider_confirmation", CASES[0].lines, { status: "exported" })]);
    expect(r.included.map((j) => j.id)).toEqual(CASES.map((j) => j.id));
    expect(r.skipped).toEqual([{ id: "JP-OPEN", reason: "payment INV-9 has an open exception" }, { id: "JP-NOFLAG", reason: "reconciliation not approved" },
      { id: "JP-SUP", reason: "journal is superseded" }, { id: "JP-EXP", reason: "journal is exported" }]);
  });

  it("posting date: the journal's own date in DD/MM/YYYY, never re-dated; no date means left out", () => {
    const x = xeroManualJournalCsv([J("JP-D", "settlement", CASES[4].lines, { entryDate: "2026-11-01" }), J("JP-ND", "settlement", CASES[4].lines, { entryDate: null })], "SGD");
    expect(x.body).toContain(",01/11/2026,");
    expect(x.skipped).toEqual([{ id: "JP-ND", reason: "no posting date (no block time or bank value date)" }]);
  });

  it("period lock: a journal dated on or before the lock date is left out, not moved", () => {
    const js = [J("JP-L1", "settlement", CASES[4].lines, { entryDate: "2026-10-31" }), J("JP-L2", "settlement", CASES[4].lines, { entryDate: "2026-11-01" })];
    const r = xeroManualJournalCsv(js, "SGD", { lockDate: "2026-10-31" });
    expect(r.journals).toBe(1);
    expect(r.body).toContain("JP-L2");
    expect(r.body).not.toContain("31/10/2026");
    expect(r.skipped).toEqual([{ id: "JP-L1", reason: "dated 2026-10-31, on or before the lock date 2026-10-31" }]);
  });

  it("an unbalanced or invalid journal fails the whole export (nothing partial is written)", () => {
    expect(() => xeroManualJournalCsv([...CASES, J("JP-BAD", "settlement", [dr("bank", "100"), cr("provider_clearing", "99")])], "SGD")).toThrow(/JP-BAD does not balance/);
    expect(() => xeroManualJournalCsv([J("JP-NEG", "settlement", [dr("bank", "-1"), cr("provider_clearing", "-1")])], "SGD")).toThrow(/invalid line/);
  });

  it("the org's mapped Xero account codes replace the keys", () => {
    const x = xeroManualJournalCsv([CASES[0]], "SGD", { accountCodes: { provider_clearing: "1150", accounts_receivable: "610" } });
    expect([...parse(x.body).byJournal.values()][0].map((l) => l.code)).toEqual(["1150", "610"]);
  });

  it("amounts are exact for large values (no floating point)", () => {
    const x = xeroManualJournalCsv([J("JP-BIG", "settlement", [dr("bank", "900719925474099327"), cr("provider_clearing", "900719925474099327")])], "SGD");
    expect(x.body).toContain("9007199254740993.27");
    expect(x.body).toContain("-9007199254740993.27");
  });
});
