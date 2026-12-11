/**
 * B-04 (customer test, 9 Dec 2026): the bank file printed the account as "…0111" and the settlement report named it
 * "FHB-SG-0000111", so every batch failed "Net = the bank line" although the statement was uploaded under that very
 * configured bank account. The tie-out now matches the batch's account on the configured account (its last four
 * characters), never on the statement's free text.
 */
import { describe, expect, it } from "vitest";
import type { BankLine, ReconcileInput } from "@/lib/clearline/merchant";
import { bankAccountMatch } from "@/lib/clearline/merchant/bridge";
import { case1 } from "@/lib/clearline/merchant/fixtures/case1";
import { reconcile } from "./helpers";

const REPORT_ACCOUNT = "FHB-SG-0000111";
/** case1 with the settlement report naming REPORT_ACCOUNT and its bank line printing the account as the bank did. */
function input(line: Partial<BankLine>): ReconcileInput {
  const i = case1();
  return { ...i, batches: i.batches.map((b) => ({ ...b, targetBankAccount: REPORT_ACCOUNT })), bankLines: i.bankLines.map((l) => ({ ...l, account: "…0111", ...line })) };
}
const bridge = (i: ReconcileInput) => reconcile(i).bridges[0];

describe("B-04: a settlement batch ties to the bank line of its configured account, whatever text the statement printed", () => {
  it("a statement uploaded under the configured account ending 0111 ties a batch naming FHB-SG-0000111", () => {
    const b = bridge(input({ configuredAccount: { id: "00000000-0000-4000-8000-000000000111", last4: "0111" } }));
    expect([b.checks.netEqualsBankLine, b.tied, b.bankLineId]).toEqual([true, true, "BL-SG-1125-01"]);
    expect(b.bankAccountNote).toBe('Settlement report account "FHB-SG-0000111" ends in 0111, the configured bank account this statement was uploaded under; the statement printed it as "…0111".');
  });
  it("without a configured account the free text still has to agree: \"…0111\" is not \"FHB-SG-0000111\"", () => {
    const b = bridge(input({}));
    expect([b.checks.netEqualsBankLine, b.tied, b.bankLineId]).toEqual([false, false, null]);
  });
  it("a statement uploaded under another configured account (ending 0112) never ties the batch", () => {
    const b = bridge(input({ configuredAccount: { id: "00000000-0000-4000-8000-000000000112", last4: "0112" } }));
    expect([b.checks.netEqualsBankLine, b.tied]).toEqual([false, false]);
  });
  it("the account still only makes the line a candidate: a wrong amount on the right account does not tie", () => {
    const b = bridge(input({ configuredAccount: { id: "00000000-0000-4000-8000-000000000111", last4: "0111" }, amountMinor: 596_123n }));
    expect([b.checks.netEqualsBankLine, b.tied]).toEqual([false, false]);
  });
  it("matching rules: same text; last four of the configured account, ignoring case and punctuation; nothing shorter", () => {
    const line = (account: string, last4?: string): BankLine => ({ bankLineId: "L", account, currency: "SGD", valueDate: "2026-11-25", amountMinor: 1n, description: "", source: "csv_import", provenance: "",
      ...(last4 === undefined ? {} : { configuredAccount: { id: "A", last4 } }) });
    expect(bankAccountMatch(line("FHB-SG-0000111"), "FHB-SG-0000111")?.by).toBe("same_text");
    expect(bankAccountMatch(line("…0111", "0111"), "fhb sg 0000 111")?.by).toBe("configured_account");
    expect(bankAccountMatch(line("…ab12", "AB12"), "DE89 3704 0044 0532 01AB 12")?.by).toBe("configured_account");
    expect(bankAccountMatch(line("…0111", "0111"), "FHB-SG-0000112")).toBeNull();
    expect(bankAccountMatch(line("…0111", "111"), "FHB-SG-0000111")).toBeNull(); // a configured value must have four characters
    expect(bankAccountMatch(line("…0111"), "FHB-SG-0000111")).toBeNull(); // no configured account: text only
  });
});
