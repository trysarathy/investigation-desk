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

/** One line of the "Blockers to close" card (v3 §10 screen 2, D3 part 2). */
export interface Blocker {
  key: string;
  title: string;
  detail: string;
  /** Who owns it, as role names; empty when no one is named (said as "Unassigned" on the page). */
  owners: string[];
  /** Whole days since the oldest item was opened, against the data-as-of time; null when there is no date. */
  ageDays: number | null;
  done: boolean;
  href: string;
}

export interface BlockersInput {
  month: string;
  entityId: string;
  groups: readonly { type: string; label: string; count: number; valueUnknown: number; owners: string[] }[];
  /** Oldest openedAt (ISO) per exception type. */
  oldestOpenedAt: Readonly<Record<string, string>>;
  /** Open payments that no open exception names (suggested matches waiting for a person). */
  awaitingReview: number;
  missingData: number;
  /** Where the missing-data count links (the payments behind it). */
  missingHref: string;
  periodStatus: "open" | "requested" | "locked" | "rejected";
  /** Reference time for ages (the data-as-of time), ms since epoch. */
  refMs: number;
  roleLabel: (role: string) => string;
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * The blockers to close, most items first, then the month sign-off as the last line (done when the month is locked).
 * Pure; only counts the cockpit already holds, so the card never says more than the numbers above it.
 */
export function blockersToClose(b: BlockersInput): Blocker[] {
  const e = encodeURIComponent(b.entityId);
  const age = (iso: string | undefined) => (iso ? Math.max(0, Math.floor((b.refMs - Date.parse(iso)) / 86_400_000)) : null);
  const rows: Blocker[] = b.groups.map((g) => ({
    key: `type:${g.type}`,
    title: `${g.label}: ${g.count.toLocaleString("en-US")} open`,
    detail: g.valueUnknown ? `${g.valueUnknown.toLocaleString("en-US")} without a known value` : "Each one opens with its evidence and the next step",
    owners: g.owners.map(b.roleLabel),
    ageDays: age(b.oldestOpenedAt[g.type]),
    done: false,
    href: `/control/merchant/exceptions?entity=${e}&type=${encodeURIComponent(g.type)}`,
  }));
  if (b.awaitingReview > 0) rows.push({
    key: "review", title: `${plural(b.awaitingReview, "suggested match", "suggested matches")} waiting for a person`,
    detail: "Clearline proposed the invoice; a person confirms or rejects it", owners: [], ageDays: null, done: false,
    href: `/control/merchant/exceptions?entity=${e}#review`,
  });
  if (b.missingData > 0) rows.push({
    key: "missing", title: `${plural(b.missingData, "payment", "payments")} missing data`,
    detail: "Chain data, the issuer freeze check, finality or a rate is not in yet", owners: [], ageDays: null, done: false,
    href: b.missingHref,
  });
  rows.push({
    key: "signoff",
    title: b.periodStatus === "locked" ? `${monthName(b.month)} signed off and locked` : b.periodStatus === "requested" ? `Sign-off of ${monthName(b.month)} waiting for an Admin` : `Sign-off of ${monthName(b.month)}`,
    detail: b.periodStatus === "locked" ? "Nothing in this month can change" : "An Admin locks the month once nothing above is open",
    owners: [b.roleLabel("admin")], ageDays: null, done: b.periodStatus === "locked",
    href: "#signoff",
  });
  return rows;
}
