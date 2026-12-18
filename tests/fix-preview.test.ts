/**
 * v3 Step 5 (master prompt §3 WOW 4, §8 component list): FixPreview shows the exact journal lines a suggested fix would
 * produce, says whether they balance, and says plainly that nothing is posted while posting is off (F2).
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fixPreviewModel, fixPreviewFromProposal } from "../src/components/ui/fix-preview";
import { FixPreview } from "../src/components/ui/FixPreview";
import type { JournalProposal } from "../src/lib/clearline/merchant/journal";

const lines = [
  { side: "debit" as const, account: "Bank fees (6050)", amountMinor: 1_240n },
  { side: "credit" as const, account: "Accounts receivable", amountMinor: 1_240n },
];

describe("fixPreviewModel", () => {
  it("balanced entry: totals equal, exact decimals, preview-only footer while posting is off", () => {
    const m = fixPreviewModel({ title: "Record 12.40 as bank fee", currency: "USD", decimals: 2, entryDate: "2026-11-30", lines, postingEnabled: false });
    expect(m.balanced).toBe(true);
    expect(m.debitTotal).toBe("12.40");
    expect(m.creditTotal).toBe("12.40");
    expect(m.rows.map((r) => [r.debit, r.credit])).toEqual([["12.40", ""], ["", "12.40"]]);
    expect(m.balanceSentence).toBe("Balanced: debits 12.40 USD = credits 12.40 USD.");
    expect(m.postingSentence).toBe("Preview only. Nothing is posted to Xero; approving queues a ready-to-import journal file.");
    expect(m.canApprove).toBe(true);
  });

  it("an unbalanced entry can never be approved and says by how much it is off (signed)", () => {
    const m = fixPreviewModel({ title: "x", currency: "USD", decimals: 2, entryDate: null, lines: [lines[0], { ...lines[1], amountMinor: 1_200n }], postingEnabled: true });
    expect(m.balanced).toBe(false);
    expect(m.canApprove).toBe(false);
    expect(m.balanceSentence).toBe("Does not balance: debits exceed credits by 0.40 USD. This fix cannot be approved.");
  });

  it("posting on still needs an approver; lines that wait for an approval are marked", () => {
    const m = fixPreviewModel({ title: "x", currency: "USD", decimals: 2, entryDate: "2026-11-30", postingEnabled: true,
      lines: [{ ...lines[0], onApproval: "write-off approval" }, lines[1]] });
    expect(m.postingSentence).toBe("Posts to Xero only after an Approver approves it.");
    expect(m.rows[0].note).toBe("Posts only after write-off approval");
  });

  it("an empty fix (no entry) is stated, not shown as balanced", () => {
    const m = fixPreviewModel({ title: "Leave open", currency: "USD", decimals: 2, entryDate: null, lines: [], postingEnabled: false });
    expect(m.balanceSentence).toBe("No journal entry: this fix changes no balances.");
  });

  it("maps an engine JournalProposal to account names, flags the pending posting rule", () => {
    const p = {
      label: "Test mode · illustrative data", id: "j1", kind: "provider_confirmation", status: "proposed", postingRuleStatus: "pending_sign_off",
      ruleId: "J1", entityId: "e", currency: "USD", entryDate: "2026-11-30", memo: "m",
      lines: [{ side: "debit", account: "provider_clearing", amountMinor: 500_000n }, { side: "credit", account: "accounts_receivable", amountMinor: 500_000n }],
      evidence: { orderIds: [], providerPaymentIds: [], txHashes: [] },
    } as unknown as JournalProposal;
    const i = fixPreviewFromProposal(p, { title: "Close INV-1042", postingEnabled: false });
    expect(i.lines.map((l) => l.account)).toEqual(["Provider clearing", "Accounts receivable"]);
    expect(fixPreviewModel(i).pendingSignOff).toBe(true);
  });
});

describe("FixPreview", () => {
  it("renders a table with debit and credit columns, totals and both sentences; no raw colours", () => {
    const html = renderToStaticMarkup(h(FixPreview, { title: "Record 12.40 as bank fee", currency: "USD", decimals: 2, entryDate: "2026-11-30", lines, postingEnabled: false }));
    expect(html).toContain("<th scope=\"col\">Debit</th>");
    expect(html).toContain("Bank fees (6050)");
    expect(html).toContain("Balanced: debits 12.40 USD = credits 12.40 USD.");
    expect(html).toContain("Preview only.");
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgb\(/);
  });
});

describe("FixPreview with no entry", () => {
  it("shows no empty table, only the title and the no-entry sentence", () => {
    const html = renderToStaticMarkup(h(FixPreview, { title: "Leave open", currency: "USD", decimals: 2, entryDate: null, lines: [], postingEnabled: false }));
    expect(html).not.toContain("<table");
    expect(html).toContain("No journal entry: this fix changes no balances.");
  });
});
