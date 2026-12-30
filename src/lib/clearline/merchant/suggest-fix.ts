/**
 * Suggested fixes per exception type (master prompt v3 §3 WOW 4, Step 8 plan item 2). Pure and deterministic: the
 * page passes the exception's type and the amount still to explain; this file says which fixes a finance user may
 * choose, the exact journal lines each would produce (exact minor units, bigint), and who must approve it.
 *
 * Rules that never bend:
 *  - Nothing here posts, approves or moves money. Every fix with lines is a proposal through the existing
 *    `merchant_resolution` approval (four-eyes); real posting stays off (F2).
 *  - A safety type (counterfeit token, look-alike address, wrong network, frozen address) never gets a one-click
 *    fix: only "Investigate" and "Leave open", and the page shows the SafetyAlert.
 *  - When the amount is unknown (it needs a recorded rate), no fix with journal lines is offered.
 *  - The suspense entry's credit side is an accounting choice (POSTING_RULES §2 SUS is DRAFT): it is shown as
 *    "pending sign-off" with no lines and cannot be approved.
 *  - Every option with lines balances (tested for every type).
 */
import type { SafetyKind } from "@/components/ui/safety";
import { exceptionTypeLabel, MISSING_DATA_RULES, REORG_TYPE } from "./close-cockpit";
import type { JournalLine } from "./journal";
import type { CustomerAsk } from "./customer-email";

export type FixApproval = "none" | "approver" | "two_person";
export interface FixOption {
  id: "record_shortfall" | "ask_customer" | "write_off" | "hold_credit" | "refund_outside" | "assign_invoice" | "suspense" | "rerun" | "investigate" | "leave_open";
  label: string;
  /** One plain sentence: what choosing this does. */
  sentence: string;
  approval: FixApproval;
  /** Exact journal lines (positive minor units; the side says debit or credit). Empty: this fix changes no balances. */
  lines: Pick<JournalLine, "side" | "account" | "amountMinor" | "onApproval">[];
  pendingSignOff: boolean;
  /** False when the fix cannot be chosen yet; `blockedReason` says why. */
  available: boolean;
  blockedReason?: string;
  recommended: boolean;
  /** "Ask the customer" only: which draft email the page offers (B254, `customer-email.ts`). */
  ask?: CustomerAsk;
}
export interface SuggestedFix { type: string; label: string; safety: SafetyKind | null; options: FixOption[] }
export interface SuggestFixInput {
  type: string;
  /** Amount still to explain in the entity's minor units (short for underpaid, excess for overpaid); null when it needs a recorded rate. */
  amountMinor: bigint | null;
  currency: string;
}

export const SAFETY_TYPES: Readonly<Record<string, SafetyKind>> = {
  "M1.identity.lookalike_token": "counterfeit_token",
  "M1.identity.unknown_token": "counterfeit_token",
  "M1.identity.address_poisoning": "address_poisoning",
  "M2.reference.address_poisoning": "address_poisoning",
  "M1.identity.wrong_network": "wrong_network",
  "M2.reference.wrong_network": "wrong_network",
  "M1.identity.issuer_frozen_deposit": "frozen_address",
  "M1.identity.issuer_frozen_sender": "frozen_address",
};

const NEEDS_RATE = "The amount needs a recorded rate first, so no journal can be proposed.";

function opt(o: Partial<FixOption> & Pick<FixOption, "id" | "label" | "sentence">): FixOption {
  return { approval: "none", lines: [], pendingSignOff: false, available: true, recommended: false, ...o };
}
const leaveOpen = (recommended = false) => opt({ id: "leave_open", label: "Leave open", sentence: "Keep the exception open. The month cannot read ready while it is open.", recommended });
const investigate = (recommended = true) => opt({ id: "investigate", label: "Investigate", sentence: "Assign an owner and attach evidence. Nothing changes in the ledger.", recommended });
const askCustomer = (what: string, ask: CustomerAsk, recommended = false) => opt({ id: "ask_customer", ask, label: "Ask the customer", sentence: `Draft an email asking the customer ${what}. Clearline never sends it; you do.`, recommended });

/** A journal option, or the same option marked unavailable when the amount is unknown. */
function withLines(amount: bigint | null, o: Parameters<typeof opt>[0], lines: (a: bigint) => FixOption["lines"]): FixOption {
  if (amount === null) return opt({ ...o, available: false, blockedReason: NEEDS_RATE, recommended: false });
  if (amount <= 0n) return opt({ ...o, available: false, blockedReason: "There is no amount left to explain.", recommended: false });
  return opt({ ...o, lines: lines(amount) });
}

export function suggestFix(i: SuggestFixInput): SuggestedFix {
  const f = build(i);
  // a recommended fix that cannot be chosen (amount needs a rate) hands the recommendation to the first one that can
  if (!f.options.some((o) => o.recommended)) {
    const first = f.options.find((o) => o.available);
    if (first) first.recommended = true;
  }
  return f;
}

function build(i: SuggestFixInput): SuggestedFix {
  const { type, amountMinor: a } = i;
  const base = { type, label: exceptionTypeLabel(type) };
  const safety = SAFETY_TYPES[type] ?? null;
  if (safety) {
    return { ...base, safety, options: [
      opt({ id: "investigate", label: "Investigate", sentence: "Check the evidence with the customer and your security contact before anything else. There is no one-click fix for a safety alert.", recommended: true }),
      leaveOpen(),
    ] };
  }
  if (MISSING_DATA_RULES.has(type) || type === REORG_TYPE || type === "M1.chain.conflicting") {
    return { ...base, safety: null, options: [
      opt({ id: "rerun", label: "Re-run when the data is in", sentence: "Run the match again once the chain data is final and readable. Nothing changes in the ledger.", recommended: true }),
      leaveOpen(),
    ] };
  }
  switch (type) {
    case "M4.tolerance.underpayment":
      return { ...base, safety: null, options: [
        withLines(a, { id: "record_shortfall", label: "Record as a payment shortfall", sentence: "The short amount is inside your write-off policy: book it to Payment shortfall expense and close the invoice.", approval: "approver", recommended: true },
          (x) => [{ side: "debit", account: "payment_shortfall_expense", amountMinor: x, onApproval: "an Approver approves the shortfall" }, { side: "credit", account: "accounts_receivable", amountMinor: x }]),
        askCustomer("to pay the short amount", "short_amount"),
        leaveOpen(),
      ] };
    case "M4.tolerance.underpayment_beyond_band":
    case "M4.tolerance.unexplained":
      return { ...base, safety: null, options: [
        askCustomer("to pay the short amount", "short_amount", true),
        withLines(a, { id: "write_off", label: "Write off", sentence: "The short amount is outside your write-off policy: writing it off needs two people (the preparer never approves).", approval: "two_person" },
          (x) => [{ side: "debit", account: "payment_shortfall_expense", amountMinor: x, onApproval: "two people approve the write-off" }, { side: "credit", account: "accounts_receivable", amountMinor: x }]),
        leaveOpen(),
      ] };
    case "M4.partial.balance_link_open":
      return { ...base, safety: null, options: [askCustomer("when the balance will be paid", "balance_date", true), leaveOpen()] };
    case "M4.tolerance.overpayment":
    case "M4.tolerance.overpayment_beyond_band":
      return { ...base, safety: null, options: [
        opt({ id: "hold_credit", label: "Hold as customer credit", sentence: "The excess already sits in Customer overpayments (a liability) from the payment entry. Confirm it stays there.", approval: "approver", recommended: true }),
        withLines(a, { id: "refund_outside", label: "Refund outside Clearline", sentence: "You send the refund from your own bank or wallet; Clearline never moves money. The entry posts once the refund shows on your statement.", approval: "approver", pendingSignOff: true },
          (x) => [{ side: "debit", account: "customer_overpayments", amountMinor: x }, { side: "credit", account: "bank", amountMinor: x, onApproval: "the refund shows on the bank statement" }]),
        leaveOpen(),
      ] };
    case "M4.tolerance.overpayment.duplicate":
      // B106: the customer paid the same amount twice, so the usual answer is to refund one copy (outside Clearline)
      return { ...base, safety: null, options: [
        withLines(a, { id: "refund_outside", label: "Refund the second payment", sentence: "The customer paid the same amount twice. You send one copy back from your own bank or wallet; Clearline never moves money. The entry posts once the refund shows on your statement.", approval: "approver", pendingSignOff: true, recommended: true },
          (x) => [{ side: "debit", account: "customer_overpayments", amountMinor: x }, { side: "credit", account: "bank", amountMinor: x, onApproval: "the refund shows on the bank statement" }]),
        opt({ id: "hold_credit", label: "Hold as customer credit", sentence: "Keep the second payment in Customer overpayments (a liability) against the customer's next invoice, if they agree.", approval: "approver" }),
        leaveOpen(),
      ] };
    case "M2.reference.unidentified_receipt":
      return { ...base, safety: null, options: [
        opt({ id: "assign_invoice", label: "Assign to an invoice", sentence: "Pick the invoice from the ranked candidates; the match runs again and proposes the payment entry.", approval: "approver", recommended: true }),
        opt({ id: "suspense", label: "Park in suspense", sentence: "Which account the suspense entry credits is an accounting choice that needs your accountant's sign-off first.", approval: "approver", pendingSignOff: true, available: false, blockedReason: "Suspense posting rule is awaiting accountant sign-off (POSTING_RULES §2)." }),
        askCustomer("which invoice this payment was for", "which_invoice"),
        leaveOpen(),
      ] };
    case "M3.currency.token_mismatch":
      return { ...base, safety: null, options: [askCustomer("why a different token was sent", "token_sent", true), investigate(false), leaveOpen()] };
    default:
      return { ...base, safety: null, options: [investigate(), leaveOpen()] };
  }
}

/** Debits equal credits (empty is balanced: no entry). */
export const fixBalances = (o: Pick<FixOption, "lines">): boolean =>
  o.lines.reduce((t, l) => t + (l.side === "debit" ? l.amountMinor : -l.amountMinor), 0n) === 0n;

/** The amount a fix would book: the excess for an overpayment, else the open balance; null when it needs a rate. */
export function fixAmountMinor(type: string, ledger: { openBalanceMinor?: string | null; customerOverpaymentMinor?: string | null } | null | undefined, needsRate: boolean): bigint | null {
  if (!ledger || needsRate) return null;
  const raw = type.includes("overpayment") ? ledger.customerOverpaymentMinor : ledger.openBalanceMinor;
  if (raw === null || raw === undefined || raw === "") return null;
  const v = BigInt(raw);
  return v < 0n ? -v : v;
}

const dec = (m: bigint, d: number): string => {
  if (d === 0) return m.toString();
  const s = m.toString().padStart(d + 1, "0");
  return `${s.slice(0, -d)}.${s.slice(-d)}`;
};

/**
 * B293 (mockup 05 "Hold 40.00 as customer credit", "Write off 9.91 ..."): the queue's Suggested resolution names the
 * amount the fix is about, when it is known. `amount` is already formatted ("1,056.17 SGD") from the same exact minor
 * units the fix would book (`fixAmountMinor`); null (needs a rate, nothing left, a safety or data case) keeps the plain label.
 * Only these wordings carry an amount; every other fix, and "Ask the customer" for anything but the short amount, stays as is.
 */
export function suggestionLabel(o: Pick<FixOption, "id" | "label" | "available" | "ask">, amount: string | null): string {
  if (!amount || !o.available) return o.label;
  switch (o.id) {
    case "record_shortfall": return `Record ${amount} as a payment shortfall`;
    case "write_off": return `Write off ${amount}`;
    case "hold_credit": return `Hold ${amount} as customer credit`;
    case "refund_outside": return o.label === "Refund the second payment" ? `Refund the second payment of ${amount}` : `Refund ${amount} outside Clearline`;
    case "ask_customer": return o.ask === "short_amount" ? `Ask the customer for ${amount}` : o.label;
    default: return o.label;
  }
}

/** The resolution note a chosen fix pre-fills (the person edits it before sending it for approval). */
export function resolutionNote(o: FixOption, currency: string, decimals: number, accountName: (a: FixOption["lines"][number]["account"]) => string): string {
  const head = `${o.label}: ${o.sentence}`;
  if (!o.available || o.lines.length === 0) return head;
  const parts = o.lines.map((l) => `${l.side === "debit" ? "Dr" : "Cr"} ${accountName(l.account)} ${dec(l.amountMinor, decimals)} ${currency}`);
  return `${head} Journal (proposal, posts only after approval): ${parts.join(" / ")}.`;
}
