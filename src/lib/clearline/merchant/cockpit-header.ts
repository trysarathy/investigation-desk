import type { CloseCockpit } from "./close-cockpit";

/**
 * v3 §10 screen 2 header (D3): the one-line answer, the open-exception totals and the month's name, from the close
 * cockpit model only. Pure; every number is a count or a sum of numbers the cockpit already shows (nothing invented).
 */
export interface CockpitHeader {
  /** "November 2026" for "2026-11" (the entity's own calendar month, as the cockpit counts it). */
  monthName: string;
  /** Payments still blocking the close: open plus missing data. */
  blockers: number;
  answer: string;
  openExceptions: number;
  /** Sum of the known amounts to explain, entity minor units, as a decimal string. */
  openValueMinor: string;
  /** Open exceptions whose amount needs a recorded rate (not in openValueMinor). */
  openValueUnknown: number;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function monthName(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return Number.isInteger(y) && m >= 1 && m <= 12 ? `${MONTHS[m - 1]} ${y}` : month;
}

export function cockpitHeader(month: string, cc: Pick<CloseCockpit, "completeness" | "exceptionsByType">): CockpitHeader {
  const total = cc.completeness.matchedBySystem + cc.completeness.approvedByPerson + cc.completeness.open + cc.completeness.missingData;
  const blockers = cc.completeness.open + cc.completeness.missingData;
  const answer = total === 0 ? "Can this period be closed? Not yet: no payments are loaded for it."
    : blockers === 0 ? "Can this period be closed? Yes: every payment is matched."
      : `Can this period be closed? ${blockers.toLocaleString("en-US")} ${blockers === 1 ? "blocker remains" : "blockers remain"}.`;
  return {
    monthName: monthName(month),
    blockers,
    answer,
    openExceptions: cc.exceptionsByType.reduce((n, x) => n + x.count, 0),
    openValueMinor: cc.exceptionsByType.reduce((n, x) => n + BigInt(x.valueMinor), 0n).toString(),
    openValueUnknown: cc.exceptionsByType.reduce((n, x) => n + x.valueUnknown, 0),
  };
}

/** Bar widths for the "Exceptions by type" card: share of the largest known value, 0–1 (decoration; the numbers are in the table). */
export function typeBars(groups: readonly { type: string; valueMinor: string }[]): Record<string, number> {
  const max = groups.reduce((m, g) => (BigInt(g.valueMinor) > m ? BigInt(g.valueMinor) : m), 0n);
  return Object.fromEntries(groups.map((g) => [g.type, max === 0n ? 0 : Number((BigInt(g.valueMinor) * 1000n) / max) / 1000]));
}
