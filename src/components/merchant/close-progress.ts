/**
 * Pure display helpers of the month-end "Close" view: which month to open, and the three progress buckets of a month's
 * payments. They only read decisions the engine already stored; they decide nothing.
 */

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The latest YYYY-MM in the list (any order; malformed entries ignored), or null when there is none. */
export function latestMonthWithData(months: readonly string[]): string | null {
  let best: string | null = null;
  for (const m of months) if (MONTH.test(m) && (best === null || m > best)) best = m;
  return best;
}

export interface CloseProgress {
  /** Engine decision "matched" or "matched_with_difference" (the engine's closing decisions). */
  matched: number;
  /** Of `matched`, those matched with a difference inside the tolerance band. */
  withDifference: number;
  /** Engine decision "suggested_for_review", or any decision this view does not know (never counted as matched). */
  needsReview: number;
  /** Engine decision "exception". */
  blocked: number;
  total: number;
}

/** Buckets a month's payments by their stored decision (counts per decision, as the server view returns them). */
export function closeProgress(byDecision: Readonly<Record<string, number>>): CloseProgress {
  const p: CloseProgress = { matched: 0, withDifference: 0, needsReview: 0, blocked: 0, total: 0 };
  for (const [d, n] of Object.entries(byDecision)) {
    if (!n) continue;
    p.total += n;
    if (d === "matched") p.matched += n;
    else if (d === "matched_with_difference") { p.matched += n; p.withDifference += n; }
    else if (d === "exception") p.blocked += n;
    else p.needsReview += n;
  }
  return p;
}

/** Whole percentages of the three buckets that add up to 100 (largest remainder); all 0 when there are no payments. */
export function closePercents(p: CloseProgress): { matched: number; needsReview: number; blocked: number } {
  if (!p.total) return { matched: 0, needsReview: 0, blocked: 0 };
  const keys = ["matched", "needsReview", "blocked"] as const;
  const raw = keys.map((k) => (p[k] * 100) / p.total);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const byRemainder = [0, 1, 2].sort((a, b) => (raw[b] - out[b]) - (raw[a] - out[a]));
  for (const i of byRemainder) if (left > 0 && raw[i] > out[i]) { out[i]++; left--; }
  return { matched: out[0], needsReview: out[1], blocked: out[2] };
}

const payments = (n: number) => (n === 1 ? "1 payment" : `${n} payments`);

/** One plain sentence saying what is left before the month can close. */
export function closeSentence(p: CloseProgress, monthName: string): string {
  if (!p.total) return `There are no payments in ${monthName} yet, so there is nothing to match.`;
  if (p.needsReview && p.blocked) return `${payments(p.needsReview)} ${p.needsReview === 1 ? "needs" : "need"} review and ${p.blocked} ${p.blocked === 1 ? "is" : "are"} blocked before this month can close.`;
  if (p.needsReview) return `${payments(p.needsReview)} ${p.needsReview === 1 ? "needs" : "need"} review before this month can close.`;
  if (p.blocked) return `${payments(p.blocked)} ${p.blocked === 1 ? "is" : "are"} blocked before this month can close.`;
  if (p.total === 1) return `The only payment in ${monthName} is matched. Work through the remaining steps, then sign the month off.`;
  return `All ${payments(p.total)} in ${monthName} are matched. Work through the remaining steps, then sign the month off.`;
}

/** "December 2026" for "2026-12" (the raw value when it is not a month). */
export function monthName(month: string): string {
  if (!MONTH.test(month)) return month;
  const [y, m] = month.split("-").map(Number);
  return `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][m - 1]} ${y}`;
}
