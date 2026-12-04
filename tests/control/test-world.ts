/**
 * The Control test world's accounting period, independent of today's date (v1/self-serve part 5).
 *
 * The fictional sample (src/lib/clearline/sample.ts) is dated November 2026 and opens one accounting period,
 * "2026-11" = [2026-11-01, 2026-12-01) in Asia/Singapore calendar dates. The tests then record new evidence through the
 * real engine path, which stamps it with the REAL clock (e.g. tests/control/accounting.test.ts lets the s4 stablecoin
 * transfer reach finality). From 1 December 2026 that evidence fell outside the only open period, so no journal
 * proposal was made and 7 accounting tests failed. Faking the clock would hide what the engine really does; instead the
 * test world opens ONE period that runs from the sample's first day to the end of the month that contains "now plus two
 * days" in the organisation's time zone. So:
 *   - in November 2026 (up to the 29th, Singapore time) it is exactly the sample's "2026-11" period: nothing changes;
 *   - on any later day it is e.g. "2026-11 to 2027-03" = [2026-11-01, 2027-04-01): every event stamped during the run
 *     (a run takes minutes; the two-day margin covers a run crossing midnight or a month or year end) is in it;
 *   - the month boundary is computed in Asia/Singapore, not UTC (2026-11-30T16:30Z is already 1 December there).
 * Production, the admin CLI and the demo never use this: createOrganization's `sampleOptions` is set only here.
 */
import { SAMPLE_ACCOUNTING_PERIOD, type SampleWorkspaceOptions } from "../../src/lib/clearline/sample";

const ORG_TIME_ZONE = "Asia/Singapore";
const MARGIN_MS = 2 * 86_400_000;

/** Calendar date (YYYY-MM-DD) of an instant in a time zone. */
export function zonedDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** The first day of the month after the one containing `date` (YYYY-MM-DD). */
function firstOfNextMonth(date: string): string {
  const [y, m] = date.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

/** The test world's one open accounting period for a run starting at `now`. */
export function testWorldAccountingPeriod(now: Date = new Date()): { name: string; from: string; to: string } {
  const through = zonedDate(new Date(now.getTime() + MARGIN_MS), ORG_TIME_ZONE);
  const to = firstOfNextMonth(through);
  if (to <= SAMPLE_ACCOUNTING_PERIOD.to) return { ...SAMPLE_ACCOUNTING_PERIOD };
  return { name: `${SAMPLE_ACCOUNTING_PERIOD.name} to ${through.slice(0, 7)}`, from: SAMPLE_ACCOUNTING_PERIOD.from, to };
}

/** Fixed once per test process, so every seed and every comparison in one run uses the same period. */
export const TEST_WORLD_SEED: SampleWorkspaceOptions = { accountingPeriod: testWorldAccountingPeriod() };
