/**
 * FixPreview model (master prompt v3 §3 WOW 4): the exact journal lines a suggested fix produces, whether they balance,
 * and what approving does. Integer minor units (bigint) only. An unbalanced entry can never be approved. Real posting
 * is off unless the Admin setting is on, and even then needs an Approver (F2, §7).
 */
import { minorToDecimal } from "./logic";
import { MERCHANT_ACCOUNTS, type JournalProposal } from "../../lib/clearline/merchant/journal";

export interface FixLine { side: "debit" | "credit"; account: string; amountMinor: bigint; onApproval?: string }
export interface FixPreviewInput {
  title: string; currency: string; decimals: number; entryDate: string | null; lines: readonly FixLine[];
  /** CLEARLINE_XERO_POSTING on for this tenant (off by default). */
  postingEnabled: boolean;
  pendingSignOff?: boolean;
}
export interface FixRow { account: string; debit: string; credit: string; note: string | null }
export interface FixPreviewModel {
  rows: FixRow[]; debitTotal: string; creditTotal: string; balanced: boolean; canApprove: boolean;
  balanceSentence: string; postingSentence: string; pendingSignOff: boolean;
}

export function fixPreviewModel(i: FixPreviewInput): FixPreviewModel {
  const d = i.decimals;
  let dr = 0n, cr = 0n;
  const rows = i.lines.map((l) => {
    if (l.amountMinor < 0n) throw new Error("journal line amounts are positive; the side says debit or credit");
    if (l.side === "debit") dr += l.amountMinor; else cr += l.amountMinor;
    const amt = minorToDecimal(l.amountMinor, d);
    return { account: l.account, debit: l.side === "debit" ? amt : "", credit: l.side === "credit" ? amt : "", note: l.onApproval ? `Posts only after ${l.onApproval}` : null };
  });
  const balanced = dr === cr;
  const diff = dr > cr ? dr - cr : cr - dr;
  const c = i.currency;
  const balanceSentence = i.lines.length === 0 ? "No journal entry: this fix changes no balances."
    : balanced ? `Balanced: debits ${minorToDecimal(dr, d)} ${c} = credits ${minorToDecimal(cr, d)} ${c}.`
    : `Does not balance: ${dr > cr ? "debits exceed credits" : "credits exceed debits"} by ${minorToDecimal(diff, d)} ${c}. This fix cannot be approved.`;
  const postingSentence = i.postingEnabled ? "Posts to Xero only after an Approver approves it."
    : "Preview only. Nothing is posted to Xero; approving queues a ready-to-import journal file.";
  return { rows, debitTotal: minorToDecimal(dr, d), creditTotal: minorToDecimal(cr, d), balanced, canApprove: balanced, balanceSentence, postingSentence, pendingSignOff: !!i.pendingSignOff };
}

/** An engine journal proposal as a FixPreview input (account keys → names; the posting rule is pending sign-off). */
export function fixPreviewFromProposal(p: JournalProposal, o: { title: string; postingEnabled: boolean; decimals?: number }): FixPreviewInput {
  return {
    title: o.title, currency: p.currency, decimals: o.decimals ?? 2, entryDate: p.entryDate, postingEnabled: o.postingEnabled,
    pendingSignOff: p.postingRuleStatus === "pending_sign_off",
    lines: p.lines.map((l) => ({ side: l.side, account: MERCHANT_ACCOUNTS[l.account], amountMinor: l.amountMinor, onApproval: l.onApproval })),
  };
}
