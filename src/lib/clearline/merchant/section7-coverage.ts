/**
 * Master prompt v3 §7: the posting cases the accounting layer must cover, each mapped to the journal the engine
 * proposes (`proposeJournals`) or to an explicit reason why no entry is proposed. Tested against the synthetic month in
 * tests/clearline/accounting/section7-coverage.test.ts. Every rule here is pending accountant sign-off
 * (docs/POSTING_RULES.md); nothing posts (founder decision F2).
 */
import type { JournalProposal, MerchantAccount } from "./journal";

interface CaseBase { id: string; title: string; postingRulesRef: string }
export interface EntryCase extends CaseBase {
  /** A proposal of this kind, with this line, on an order built as `scenario` (batch-level cases have none). */
  entry: { kind: JournalProposal["kind"]; scenario?: string; account: MerchantAccount; side: "debit" | "credit" };
}
export interface NoEntryCase extends CaseBase {
  noEntry: string;
  /** Checked: no proposal uses this account (on orders of `scenario`, when given). */
  mustNotUse?: { account: MerchantAccount; scenario?: string };
}
export type Section7Case = EntryCase | NoEntryCase;

export const SECTION7_COVERAGE: readonly Section7Case[] = [
  { id: "receipt", title: "Receipt against an invoice", postingRulesRef: "POSTING_RULES.md C1",
    entry: { kind: "provider_confirmation", scenario: "exact", account: "accounts_receivable", side: "credit" } },
  { id: "partial", title: "Partial payment (several payments, one invoice)", postingRulesRef: "POSTING_RULES.md C2",
    entry: { kind: "provider_confirmation", scenario: "partial_completed", account: "accounts_receivable", side: "credit" } },
  { id: "overpayment_credit", title: "Overpayment held as a customer credit", postingRulesRef: "POSTING_RULES.md C5 (record type open, Q-C5)",
    entry: { kind: "provider_confirmation", scenario: "overpayment_beyond", account: "customer_overpayments", side: "credit" } },
  { id: "underpayment_within_policy", title: "Underpayment within policy, written off on approval", postingRulesRef: "POSTING_RULES.md C3 (approved, decision 2)",
    entry: { kind: "provider_confirmation", scenario: "underpayment_within", account: "payment_shortfall_expense", side: "debit" } },
  { id: "underpayment_outside_policy", title: "Underpayment outside policy", postingRulesRef: "POSTING_RULES.md C2",
    noEntry: "The cash received is booked against the invoice; the shortfall is not written off. The invoice stays open in the exceptions inbox (ask the customer, write off with approval, or leave open).",
    mustNotUse: { account: "payment_shortfall_expense", scenario: "underpayment_beyond" } },
  { id: "provider_fee", title: "Provider fee deducted from a settlement", postingRulesRef: "POSTING_RULES.md §0.4 (settlement case)",
    entry: { kind: "settlement", account: "payment_processing_fees", side: "debit" } },
  { id: "network_fee", title: "Network fee", postingRulesRef: "POSTING_RULES.md C4",
    noEntry: "On a receipt the sender pays the gas from their own native coin, so it never reduces the stablecoin received and nothing posts. A fee taken out of the amount shows as a shortfall (C2/C3). Gas the business pays only arises when it sends tokens (a refund), which Clearline does not do; a person posts that." },
  { id: "fx_difference", title: "FX / re-quote difference", postingRulesRef: "POSTING_RULES.md §0.2 (Re-quote / rate difference), Q3",
    entry: { kind: "provider_confirmation", scenario: "rate_difference", account: "requote_rate_difference", side: "debit" } },
  { id: "settlement_to_bank", title: "Settlement to bank", postingRulesRef: "POSTING_RULES.md §0.4 (settlement case)",
    entry: { kind: "settlement", account: "bank", side: "debit" } },
  { id: "refund_record_only", title: "Refund (record only; Clearline moves no money)", postingRulesRef: "POSTING_RULES.md §0.2 (Sales refunds), C13",
    entry: { kind: "refund", account: "sales_refunds", side: "debit" } },
];
