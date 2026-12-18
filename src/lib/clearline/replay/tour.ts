/**
 * Public replay demo (master prompt v3 §10 screen 11, Step 11): a deterministic five-step tour along the clear line,
 * connect → match → exception → fix → certificate, built from what the matching engine actually decides on a month.
 * Pure: no I/O, no clock. The same inputs always give the same tour, so the walkthrough is repeatable and resettable.
 *
 * The public address (founder decision F4) is a config value, CLEARLINE_REPLAY_ADDRESS. Reading that address's real
 * transfers needs a chain data provider reachable from the server and is not built yet (docs/LATER.md), so today the
 * tour always runs on the labelled synthetic month and the banner says so. It never shows a real company as a customer.
 */
import { explainMatch } from "../merchant/explain";
import { reconcile } from "../merchant/reconcile";
import { exceptionTypeLabel } from "../merchant/close-cockpit";
import { suggestFix, type SuggestedFix } from "../merchant/suggest-fix";
import type { MatchRecord, ReconcileInput } from "../merchant/types";
import { detectWallet, type DetectedWallet } from "../onboarding/wallets";

/** The spec's banner, for when the tour runs on a real public address's transfers. */
export const REPLAY_BANNER_REAL = "Real blockchain data, sample invoices and company. Not a customer.";
/** The banner while the tour runs on the synthetic month (today, always). */
export const REPLAY_BANNER_SYNTHETIC = "Synthetic month: fictional transfers, invoices and company. Not a customer.";

export interface ReplayConfig {
  /** The configured public address, detected; null when unset. */
  address: DetectedWallet | null;
  /** A plain sentence when CLEARLINE_REPLAY_ADDRESS is set but is not a usable Ethereum or Tron address. */
  problem: string | null;
}

export function replayConfig(env: { CLEARLINE_REPLAY_ADDRESS?: string }): ReplayConfig {
  const raw = env.CLEARLINE_REPLAY_ADDRESS?.trim();
  if (!raw) return { address: null, problem: null };
  const d = detectWallet(raw);
  return "network" in d ? { address: d, problem: null } : { address: null, problem: `The replay address is set but cannot be used: ${d.message}` };
}

/** What the page says about the data source. Real-transfer replay is not wired yet, so the mode is always synthetic. */
export function replaySource(cfg: ReplayConfig): { mode: "synthetic"; banner: string; note: string } {
  const note = cfg.problem
    ? cfg.problem
    : cfg.address
      ? `Public address configured (${cfg.address.summary}). Reading its real transfers is not built yet, so this tour runs on the synthetic month.`
      : "No public address is configured yet (founder decision F4), so this tour runs on the synthetic month.";
  return { mode: "synthetic", banner: REPLAY_BANNER_SYNTHETIC, note };
}

export type TourStepId = "connect" | "match" | "exception" | "fix" | "certificate";
export const TOUR_STEPS: readonly { id: TourStepId; title: string }[] = [
  { id: "connect", title: "Connect" },
  { id: "match", title: "Match" },
  { id: "exception", title: "Exception" },
  { id: "fix", title: "Fix" },
  { id: "certificate", title: "Certificate" },
];

export interface Tour {
  connect: { entities: number; invoices: number; transfersByNetwork: { network: string; transfers: number }[] };
  match: { invoices: number; /** Payments the engine decided (one per invoice that received money). */ payments: number; /** Invoices with no payment seen this month: not an exception, just still owed. */ unpaid: number; matched: number; review: number; exceptions: number; example: { orderId: string; sentence: string; band: string } | null };
  exception: { orderId: string; type: string; typeLabel: string; sentence: string; wouldDecide: string | null; currency: string; amountMinor: bigint | null } | null;
  fix: SuggestedFix | null;
  certificate: { closed: boolean; open: number; sentence: string };
}

const absMinor = (r: MatchRecord): bigint | null => {
  const d = r.explanation.differences.find((x) => x.amountMinor !== 0n);
  return d ? (d.amountMinor < 0n ? -d.amountMinor : d.amountMinor) : null;
};

/** Run the engine over the month once and pick the tour's examples deterministically (first in input order). */
export function buildTour(inputs: readonly ReconcileInput[]): Tour {
  const byNetwork = new Map<string, number>();
  for (const i of inputs) for (const t of i.transfers) byNetwork.set(t.network, (byNetwork.get(t.network) ?? 0) + 1);
  const records = inputs.flatMap((i) => reconcile(i).records);
  const invoices = inputs.reduce((s, i) => s + i.invoices.length, 0);
  const count = { matched: 0, review: 0, exceptions: 0 };
  for (const r of records) {
    const d = r.explanation.decision;
    if (d === "matched" || d === "matched_with_difference") count.matched++;
    else if (d === "suggested_for_review") count.review++;
    else count.exceptions++;
  }
  const firstMatched = records.find((r) => r.explanation.decision === "matched");
  // prefer an exception that has a money fix to show; fall back to any exception
  const exceptions = records.filter((r) => r.explanation.decision === "exception");
  const ex = exceptions.find((r) => r.explanation.ruleId.startsWith("M4.tolerance.") && absMinor(r) !== null) ?? exceptions[0];
  let exception: Tour["exception"] = null;
  let fix: SuggestedFix | null = null;
  if (ex) {
    const e = explainMatch(ex);
    const amountMinor = absMinor(ex);
    const currency = ex.ledger.invoice.currency;
    exception = { orderId: ex.orderId, type: ex.explanation.ruleId, typeLabel: exceptionTypeLabel(ex.explanation.ruleId), sentence: e.sentence, wouldDecide: e.wouldDecide ?? null, currency, amountMinor };
    fix = suggestFix({ type: ex.explanation.ruleId, amountMinor, currency });
  }
  const open = count.review + count.exceptions;
  return {
    connect: { entities: inputs.length, invoices, transfersByNetwork: [...byNetwork].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([network, transfers]) => ({ network, transfers })) },
    match: { invoices, payments: records.length, unpaid: Math.max(0, invoices - records.length), ...count, example: firstMatched ? (({ sentence, band }) => ({ orderId: firstMatched.orderId, sentence, band }))(explainMatch(firstMatched)) : null },
    exception,
    fix,
    certificate: {
      closed: open === 0,
      open,
      sentence: open === 0
        ? "Month closed: every payment is matched or decided by a person."
        : `Not closed: ${count.exceptions.toLocaleString("en-GB")} exceptions and ${count.review.toLocaleString("en-GB")} payments for review are still open. The certificate lists each one; it reads "closed" only when none is left.`,
    },
  };
}

/** `?step=` to a step index: anything missing or out of range starts the tour over at step 1. */
export function stepIndex(raw: string | string[] | undefined): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(n) && n >= 1 && n <= TOUR_STEPS.length ? n - 1 : 0;
}
