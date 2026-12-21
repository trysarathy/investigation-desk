/**
 * v4 M3b (mockup 02-transactions): the status tabs above the Transactions table. Each tab is a link that sets one
 * `result` (or `pending`) filter and keeps every other filter; its count is computed over the payments that pass every
 * other filter, so "All" equals the list without a status. Counts come from the engine's stored decisions only.
 */
export type PaymentDecision = "matched" | "matched_with_difference" | "suggested_for_review" | "exception";
export type PaymentTabId = "all" | PaymentDecision | "pending";

export interface PaymentTabCounts { all: number; byDecision: Record<PaymentDecision, number>; pending: number }

export interface PaymentTab { id: PaymentTabId; label: string; count: number; current: boolean; params: { result?: PaymentDecision; pending?: "1" } }

const ORDER: readonly [PaymentTabId, string][] = [
  ["all", "All"], ["matched", "Matched"], ["matched_with_difference", "Matched with difference"],
  ["suggested_for_review", "Needs review"], ["exception", "Exceptions"], ["pending", "Pending finality"],
];

/** Count the rows (already passed through every filter except the status) per tab. */
export function countPaymentTabs(rows: readonly { decision: string; pendingTransfers: number }[]): PaymentTabCounts {
  const byDecision: Record<PaymentDecision, number> = { matched: 0, matched_with_difference: 0, suggested_for_review: 0, exception: 0 };
  let pending = 0;
  for (const r of rows) {
    if (r.decision in byDecision) byDecision[r.decision as PaymentDecision] += 1;
    if (r.pendingTransfers > 0) pending += 1;
  }
  return { all: rows.length, byDecision, pending };
}

/** The tabs in mockup order; exactly one is current (the status filter in use, else "All"). */
export function paymentTabs(counts: PaymentTabCounts, current: { result?: string; pending?: boolean }): PaymentTab[] {
  const cur: PaymentTabId = current.pending ? "pending" : current.result && current.result in counts.byDecision ? (current.result as PaymentDecision) : "all";
  return ORDER.map(([id, label]) => ({
    id, label, current: id === cur,
    count: id === "all" ? counts.all : id === "pending" ? counts.pending : counts.byDecision[id],
    params: id === "all" ? {} : id === "pending" ? { pending: "1" } : { result: id },
  }));
}
