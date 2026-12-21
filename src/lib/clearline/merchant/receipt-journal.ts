/**
 * v4 P3 (B99): the journal entry of a payment to the company's own wallet that no provider record claims, once two
 * people have matched it to invoices. Pure. A proposal only: its posting rule is pending sign-off and nothing is posted.
 *
 *   Dr Stablecoins in own wallet / Cr Accounts receivable (one line per invoice), at the rate the Approver approved.
 *
 * Within the entity's tolerance the approved match explains the whole payment, so all of it is booked: a little more
 * than the invoices is a liability to the customer, a little less is the shortfall the second person accepted. Beyond
 * it only the matched part is booked: money nobody has explained is not given an account by guessing.
 */
import { fmtFiat, localDate, sum } from "./amounts";
import type { JournalLine, JournalProposal } from "./journal";
import type { ReceiptRef } from "./receipt";
import { TEST_MODE_LABEL, type FiatCurrency } from "./types";

export const RECEIPT_JOURNAL_PREFIX = "JP-RCPT-";
export const receiptJournalId = (r: ReceiptRef) => `${RECEIPT_JOURNAL_PREFIX}${r.network}-${r.txHash}-${r.logIndex}`;

export interface MatchedReceipt extends ReceiptRef {
  entity: { id: string; functionalCurrency: string; utcOffsetMinutes: number };
  /** The payment's value at the approved rate, and whether the match covers all of it (within tolerance). */
  currency: FiatCurrency; valueMinor: bigint; covered: boolean;
  /** The block time. */
  at: string;
  /** "1,111.00 USDT at 1.3500 SGD per USDT (Example Rate Desk)" */
  valuation: string;
  allocations: { orderId: string; amountMinor: bigint }[];
}

/** Null when there is nothing to book, or the match is not in the entity's own currency (that rule is not signed off). */
export function proposeReceiptJournal(r: MatchedReceipt): JournalProposal | null {
  const matched = sum(r.allocations.map((a) => a.amountMinor));
  if (matched <= 0n || r.currency !== r.entity.functionalCurrency) return null;
  const rest = r.valueMinor - matched, booked = r.covered ? r.valueMinor : matched;
  const lines: JournalLine[] = [
    { side: "debit", account: "own_wallet_clearing", amountMinor: booked },
    ...(r.covered && rest < 0n ? [{ side: "debit" as const, account: "payment_shortfall_expense" as const, amountMinor: -rest }] : []),
    ...r.allocations.map((a) => ({ side: "credit" as const, account: "accounts_receivable" as const, amountMinor: a.amountMinor, orderId: a.orderId })),
    ...(r.covered && rest > 0n ? [{ side: "credit" as const, account: "customer_overpayments" as const, amountMinor: rest }] : []),
  ];
  const orderIds = r.allocations.map((a) => a.orderId);
  return {
    label: TEST_MODE_LABEL, id: receiptJournalId(r), kind: "wallet_receipt", status: "proposed", postingRuleStatus: "pending_sign_off", ruleId: "J.receipt.approved_match",
    entityId: r.entity.id, currency: r.currency, entryDate: localDate(r.at, r.entity.utcOffsetMinutes),
    memo: `Payment to the company's own wallet for ${orderIds.join(", ")}: ${r.valuation}, transfer ${r.txHash}. Matched by two people; no provider record.${r.covered || rest <= 0n ? "" : ` ${fmtFiat(rest, r.currency)} of it is not matched to any invoice and is not booked.`}`,
    lines, evidence: { orderIds, providerPaymentIds: [], txHashes: [r.txHash] },
  };
}
