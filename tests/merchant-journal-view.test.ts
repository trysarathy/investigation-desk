import { describe, expect, it } from "vitest";
import { accountName, filterJournal, imbalance, journalTab, journalTabs, journalTotals, type JournalEntry } from "@/lib/clearline/merchant/journal-view";

const entry = (id: string, dr: string, cr: string, over: Partial<JournalEntry> = {}): JournalEntry => ({ id, entityId: "E1", date: "2026-11-24", currency: "SGD", status: "proposed", memo: "",
  lines: [{ side: "debit", account: "provider_clearing", amountMinor: dr, orderId: "A", batchId: null, onApproval: null }, { side: "credit", account: "accounts_receivable", amountMinor: cr, orderId: "A", batchId: null, onApproval: null }], ...over });

describe("journal view (v4 Journal)", () => {
  it("checks balance in exact integers, one cent beyond a float's range included", () => {
    expect(imbalance(entry("J1", "9007199254740993", "9007199254740993"))).toBe(0n);
    expect(imbalance(entry("J2", "9007199254740993", "9007199254740992"))).toBe(1n);
    expect(journalTotals([entry("J1", "100", "100"), entry("J2", "101", "100")]).unbalanced).toEqual(["J2"]);
  });
  it("two entries whose errors cancel out are both still reported", () => {
    const r = journalTotals([entry("J1", "101", "100"), entry("J2", "100", "101")]);
    expect(r.totals).toEqual([{ currency: "SGD", debit: "201", credit: "201" }]);
    expect(r.unbalanced).toEqual(["J1", "J2"]);
  });
  it("never adds currencies together", () => {
    expect(journalTotals([entry("J1", "100", "100"), entry("J2", "5", "5", { currency: "USD" })]).totals).toEqual([{ currency: "SGD", debit: "100", credit: "100" }, { currency: "USD", debit: "5", credit: "5" }]);
  });
  it("filters by entity and month, counts tabs and names accounts", () => {
    const es = [entry("J1", "1", "1"), entry("J2", "1", "1", { status: "approved", date: "2026-12-01" }), entry("J3", "1", "1", { date: null })];
    expect(filterJournal(es, { entity: null, month: "2026-12" }).map((e) => e.id)).toEqual(["J2"]);
    expect(filterJournal(es, { entity: "E9", month: null })).toEqual([]);
    expect(journalTabs(es, "all").map((t) => t.count)).toEqual([3, 2, 1, 0, 0]);
    expect(journalTab("x")).toBe("all");
    expect(accountName("accounts_receivable")).toBe("Accounts receivable");
  });
});
