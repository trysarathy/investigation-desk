/**
 * WOW 1 (master prompt v3 §3): the "First close" run and its live progress. Every progress event is a count taken from
 * the data actually being read or the work actually done (transfers per network, invoices found, entities matched),
 * never a timer or a guess. Pure: no I/O, no clock except the injected `now` used only to report elapsed time.
 *
 * Today this runs the labelled demo company (fictional synthetic month). Reading a person's own wallets runs the same
 * events from the chain readers; that wiring is the next Step 6 PR (docs/PROGRESS.md).
 */
import { reconcile } from "../merchant/reconcile";
import type { Decision, ReconcileInput } from "../merchant/types";
import type { FirstCloseEvent } from "./first-close-events";
export { firstCloseEventText, type FirstCloseEvent, type FirstCloseSummary } from "./first-close-events";

/** The run, as events. The last event is always `done`. */
export function* firstCloseRun(inputs: readonly ReconcileInput[], now: () => number = () => 0): Generator<FirstCloseEvent> {
  const start = now();
  const byNetwork = new Map<string, number>();
  for (const i of inputs) for (const t of i.transfers) byNetwork.set(t.network, (byNetwork.get(t.network) ?? 0) + 1);
  for (const [network, transfers] of [...byNetwork].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    yield { stage: "reading_transfers", network, transfers };
  }
  const invoices = inputs.reduce((s, i) => s + i.invoices.length, 0);
  yield { stage: "found_invoices", invoices, entities: inputs.length };

  const count: Record<Decision, number> = { matched: 0, matched_with_difference: 0, suggested_for_review: 0, exception: 0 };
  for (let k = 0; k < inputs.length; k++) {
    for (const r of reconcile(inputs[k]).records) count[r.explanation.decision]++;
    // Emitted after this entity is matched, so each event reports work done, not a forecast.
    yield { stage: "matching", entity: inputs[k].entity.name, done: k + 1, of: inputs.length };
  }

  const matched = count.matched + count.matched_with_difference;
  const transfers = [...byNetwork.values()].reduce((a, b) => a + b, 0);
  yield {
    stage: "done",
    summary: {
      invoices, transfers, matched, review: count.suggested_for_review, exceptions: count.exception,
      matchedPctTenths: invoices === 0 ? 0 : Math.floor((matched * 1000) / invoices),
      elapsedMs: Math.max(0, now() - start),
    },
  };
}
