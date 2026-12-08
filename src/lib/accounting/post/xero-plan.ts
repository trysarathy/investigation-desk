// feat/xero-part2: how one approved journal proposal becomes Xero records (docs/POSTING_RULES.md §0.9, approved
// 2026-12-08). Pure: no I/O, integer minor units (bigint) throughout.
//
//  - Every credit to Accounts Receivable becomes a Xero PAYMENT against that invoice, paid from the Stablecoin
//    Clearing account. Xero then books Dr Clearing / Cr Receivable itself and the invoice shows paid (or part paid).
//  - A split payment (allocations two people approved, drizzle/0103) becomes one Payment per allocated invoice instead.
//    The split must add up to what the journal credits to receivable plus any customer overpayment.
//  - Every other line (fees, write-offs, overpayments, rounding, refunds, bank) goes into ONE posted MANUAL JOURNAL,
//    with a Clearing line for what the Payments already debited. Lines on one account are netted; a journal that nets
//    to nothing (a plain full payment) is not sent.
//  - Q3 (approved): no FX journal rides on a Payment; the journal's currency must be the Xero organisation's base
//    currency (checked by the caller), so Xero converts nothing.
// Payments + manual journal together equal the approved journal exactly (tests/clearline/ledger/xero-plan.test.ts).

export const CLEARING = "provider_clearing";
export const RECEIVABLE = "accounts_receivable";
export const OVERPAYMENTS = "customer_overpayments";

export interface PlanLine { side: "debit" | "credit"; account: string; amountMinor: bigint; orderId?: string }
export interface PlanInput {
  journalId: string;
  lines: PlanLine[];
  /** Approved split allocations of this journal's payment, if any (invoice → amount, minor units). */
  split?: { orderId: string; amountMinor: bigint }[] | null;
}
export interface PlannedPayment { orderId: string; amountMinor: bigint }
export interface PlannedJournalLine { account: string; /** debit positive, credit negative */ signedMinor: bigint }
export interface XeroPlan { payments: PlannedPayment[]; journal: PlannedJournalLine[] | null; accounts: string[] }

export class PlanRefused extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

const signed = (l: PlanLine) => (l.side === "debit" ? l.amountMinor : -l.amountMinor);

export function planXeroPosting(input: PlanInput): XeroPlan {
  const { lines } = input;
  if (!lines.length) throw new PlanRefused("JOURNAL_EMPTY", "The journal has no lines; nothing to post.");
  for (const l of lines) {
    if ((l.side !== "debit" && l.side !== "credit") || l.amountMinor <= 0n) throw new PlanRefused("JOURNAL_INVALID", "The journal has a line that is not a positive debit or credit; nothing was posted.");
  }
  if (lines.reduce((s, l) => s + signed(l), 0n) !== 0n) throw new PlanRefused("JOURNAL_UNBALANCED", "The journal's debits and credits are not equal; nothing was posted.");
  const ar = lines.filter((l) => l.account === RECEIVABLE);
  if (ar.some((l) => l.side !== "credit")) throw new PlanRefused("RECEIVABLE_DEBIT", "The journal debits receivable. Clearline only posts payments that reduce an invoice; post this one by hand in Xero.");
  if (ar.some((l) => !l.orderId)) throw new PlanRefused("RECEIVABLE_NO_INVOICE", "A receivable line names no invoice, so no Xero payment can be applied; nothing was posted.");

  let payments: PlannedPayment[];
  let rest: PlanLine[];
  if (input.split?.length) {
    // The split replaces both the receivable lines and the overpayment line: the "excess" paid the other invoices.
    const over = lines.filter((l) => l.account === OVERPAYMENTS);
    const covered = ar.reduce((s, l) => s + l.amountMinor, 0n) + over.reduce((s, l) => s + signed(l) * -1n, 0n);
    const total = input.split.reduce((s, a) => s + a.amountMinor, 0n);
    if (input.split.some((a) => a.amountMinor <= 0n)) throw new PlanRefused("SPLIT_INVALID", "An approved split allocation is not a positive amount; nothing was posted.");
    if (total !== covered) throw new PlanRefused("SPLIT_MISMATCH", `The approved split allocates ${total} (minor units), but the journal credits ${covered} to receivable and overpayments. Approve a split that covers the payment, then post again.`);
    payments = input.split.map((a) => ({ orderId: a.orderId, amountMinor: a.amountMinor }));
    rest = lines.filter((l) => l.account !== RECEIVABLE && l.account !== OVERPAYMENTS);
  } else {
    const byOrder = new Map<string, bigint>();
    for (const l of ar) byOrder.set(l.orderId!, (byOrder.get(l.orderId!) ?? 0n) + l.amountMinor);
    payments = [...byOrder].map(([orderId, amountMinor]) => ({ orderId, amountMinor }));
    rest = lines.filter((l) => l.account !== RECEIVABLE);
  }

  // What the Payments debit to clearing comes out of the manual journal's clearing line.
  const paid = payments.reduce((s, p) => s + p.amountMinor, 0n);
  const net = new Map<string, bigint>();
  for (const l of rest) net.set(l.account, (net.get(l.account) ?? 0n) + signed(l));
  if (paid) net.set(CLEARING, (net.get(CLEARING) ?? 0n) - paid);
  const journal = [...net].filter(([, v]) => v !== 0n).map(([account, signedMinor]) => ({ account, signedMinor }));
  if (journal.reduce((s, l) => s + l.signedMinor, 0n) !== 0n) throw new PlanRefused("JOURNAL_UNBALANCED", "The rest of the journal does not balance after the payments; nothing was posted.");
  const accounts = [...new Set([...(payments.length ? [CLEARING] : []), ...journal.map((l) => l.account)])];
  return { payments, journal: journal.length ? journal : null, accounts };
}
