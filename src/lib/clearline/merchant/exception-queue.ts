/**
 * v4 M3b (mockup 05-exceptions): the exception queue's status words, tabs, age targets and filters. Pure and
 * deterministic: the server passes stored facts, this file only names and counts them (decision B71).
 *
 *   Resolved       the exception is closed.
 *   Written off    closed, and a second person approved a write-off on its payment.
 *   Investigating  not closed, and work is on record: a note or evidence is attached, or a resolution awaits approval.
 *   Open           not closed, nothing on record yet.
 * The Open tab lists everything not closed (Investigating included), so its count equals the sidebar badge and the
 * Close cockpit; the Investigating tab is the part of it that is being worked on.
 */
export type QueueStatus = "open" | "investigating" | "resolved" | "written_off";
export const QUEUE_STATUS_WORD: Readonly<Record<QueueStatus, string>> = { open: "Open", investigating: "Investigating", resolved: "Resolved", written_off: "Written off" };

export function queueStatus(e: { status: string; noteCount: number; evidenceCount: number; pendingResolution: boolean; writtenOff: boolean }): QueueStatus {
  if (e.status === "resolved") return e.writtenOff ? "written_off" : "resolved";
  return e.status === "in_review" || e.pendingResolution || e.noteCount + e.evidenceCount > 0 ? "investigating" : "open";
}
export const isClosed = (s: QueueStatus): boolean => s === "resolved" || s === "written_off";

export type QueueTabId = QueueStatus | "all";
const TABS: readonly QueueTabId[] = ["open", "investigating", "resolved", "written_off", "all"];
export const queueTab = (v: string | null | undefined): QueueTabId => (TABS as readonly string[]).includes(v ?? "") ? (v as QueueTabId) : "open";
export const inTab = (tab: QueueTabId, s: QueueStatus): boolean => (tab === "all" ? true : tab === "open" ? !isClosed(s) : s === tab);
export interface QueueTab { id: QueueTabId; label: string; count: number; current: boolean }
export const queueTabs = (rows: readonly { queueStatus: QueueStatus }[], current: QueueTabId): QueueTab[] =>
  TABS.map((id) => ({ id, label: id === "all" ? "All" : QUEUE_STATUS_WORD[id], count: rows.filter((r) => inTab(id, r.queueStatus)).length, current: id === current }));

/**
 * Age targets in days. These defaults are underpayments 3 and unidentified payments 5 from the approved design, 3 for
 * every other type (B71); since B108 an Admin sets them per entity in Settings, Matching rules, kept with the policy.
 */
export interface AgeTargets { underpayment: number; unidentified: number; other: number }
export const SLA_DAYS: Readonly<AgeTargets> = { underpayment: 3, unidentified: 5, other: 3 };
/** The bounds the database enforces (migration 0127). */
export const AGE_TARGET_MIN = 1, AGE_TARGET_MAX = 90;
export function slaDays(type: string, targets: Readonly<AgeTargets> = SLA_DAYS): number {
  if (type === "M2.reference.unidentified_receipt") return targets.unidentified;
  return type.startsWith("M4.tolerance.underpayment") ? targets.underpayment : targets.other;
}
/** The targets stored on a policy row (or the defaults when there is none). */
export const ageTargetsOf = (p: { ageTargetUnderpaymentDays: number; ageTargetUnidentifiedDays: number; ageTargetOtherDays: number } | null | undefined): AgeTargets =>
  p ? { underpayment: p.ageTargetUnderpaymentDays, unidentified: p.ageTargetUnidentifiedDays, other: p.ageTargetOtherDays } : { ...SLA_DAYS };
/** One line for the foot of the queue: the targets of every entity shown, or "differ by entity". */
export function ageTargetsLine(targets: readonly Readonly<AgeTargets>[]): string {
  const t = targets.length ? targets[0] : SLA_DAYS;
  const same = targets.every((x) => x.underpayment === t.underpayment && x.unidentified === t.unidentified && x.other === t.other);
  const d = (n: number) => (n === 1 ? "1 day" : `${n} days`);
  return same ? `Age targets: underpayments ${d(t.underpayment)}, unidentified ${d(t.unidentified)}, others ${d(t.other)}.`
    : "Age targets differ by entity; each row shows its own.";
}
/** Past its target: open longer than the target. A closed exception is never late. `targetDays` is the row's own target. */
export const overSla = (e: { type: string; openedAt: string; queueStatus: QueueStatus; targetDays?: number }, now: number): boolean =>
  !isClosed(e.queueStatus) && now - Date.parse(e.openedAt) > (e.targetDays ?? slaDays(e.type)) * 86_400_000;

/** Amber for money that did arrive but needs a choice (over, late data, wrong token); red for the rest. */
export const typeTone = (type: string): "review" | "exception" =>
  type.includes("overpayment") || type === "M3.currency.token_mismatch" || type === "M1.finality.pending" || type === "M4.partial.balance_link_open" ? "review" : "exception";

export interface QueueFilter { entity: string | null; type: string | null; owner: string | null; sla: string | null }
export interface FilterableException { entityId: string | null; type: string; ownerUserId: string | null; openedAt: string; queueStatus: QueueStatus; targetDays?: number }
/** Every toolbar filter except the tab. An unknown value matches nothing, so a stale link never shows everything. */
/**
 * B234 (mockup 05 "Owner: Me, Unassigned" and "SLA: > 2 days"): "mine" keeps what is mine plus what nobody owns yet, the
 * queue a person works from; "2d" keeps open rows opened more than two whole days ago, whatever their target.
 */
export const MY_QUEUE = "mine", OLDER_THAN_2D = "2d";
const ownerMatches = (owner: string, ownerUserId: string | null, me: string): boolean =>
  owner === MY_QUEUE ? ownerUserId === null || ownerUserId === me : owner === "none" ? ownerUserId === null : ownerUserId === (owner === "me" ? me : owner);
const olderThan = (r: { openedAt: string; queueStatus: QueueStatus }, now: number, days: number): boolean =>
  !isClosed(r.queueStatus) && now - Date.parse(r.openedAt) > days * 86_400_000;
export function filterQueue<R extends FilterableException>(rows: readonly R[], f: QueueFilter, me: string, now: number): R[] {
  return rows.filter((r) => (!f.entity || r.entityId === f.entity) && (!f.type || r.type === f.type)
    && (!f.owner || ownerMatches(f.owner, r.ownerUserId, me))
    && (!f.sla || (f.sla === "over" ? overSla(r, now) : f.sla === OLDER_THAN_2D ? olderThan(r, now, 2) : false)));
}

/** What is still to explain: signed entity minor units (short is negative, excess positive), or a token receipt. */
export type QueueAmount = { kind: "fiat"; minor: string; currency: string } | { kind: "token"; base: string; decimals: number; symbol: string } | { kind: "needs_rate" } | null;
export function ledgerAmount(l: { openBalanceMinor?: string | null; customerOverpaymentMinor?: string | null; invoice: { currency: string } } | null | undefined, needsRate: boolean): QueueAmount {
  if (!l) return null;
  if (needsRate) return { kind: "needs_rate" };
  const open = BigInt(l.openBalanceMinor || "0"), over = BigInt(l.customerOverpaymentMinor || "0");
  const v = open !== 0n ? -open : over;
  return v === 0n ? null : { kind: "fiat", minor: v.toString(), currency: l.invoice.currency };
}

/** The title's value: absolute amounts summed per currency (never across currencies), and how many rows have no fiat value. */
export function openValue(rows: readonly { amount: QueueAmount }[]): { totals: { currency: string; minor: string }[]; withoutValue: number } {
  const by = new Map<string, bigint>();
  let withoutValue = 0;
  for (const { amount: a } of rows) {
    if (a?.kind !== "fiat") { withoutValue += 1; continue; }
    const v = BigInt(a.minor);
    by.set(a.currency, (by.get(a.currency) ?? 0n) + (v < 0n ? -v : v));
  }
  return { totals: [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, v]) => ({ currency, minor: v.toString() })), withoutValue };
}

/** The transfer an unidentified-receipt exception names (match.ts writes the id as EX-UR-network-txHash-logIndex). */
/**
 * B215 (mockup 05 "Payment / invoice"): what a receipt no invoice claims is called in the queue. The sender is what a
 * controller recognises ("0x5c1d…a903 · Base"); a receipt whose transfer is not on file says "Sender not on file" (as in
 * the mockup), never the transaction hash in its place. The full hash stays in `title`.
 */
export function receiptSubject(receipt: { network: string; txHash: string }, sender: string | null, network: string, customer?: string | null): { text: string; title: string; address: boolean } {
  const short = (v: string) => (v.length > 12 ? `${v.slice(0, 6)}…${v.slice(-4)}` : v);
  const s = sender?.trim() || null, c = (s && customer?.trim()) || null;
  // B216: a sender that already paid one customer is named after it, as the workbench's Counterparty (B206)
  if (c) return { text: `${c} · ${network}`, title: `Sender ${s}, which paid ${c} before. Transaction ${receipt.txHash}.`, address: false };
  return { text: `${s ? short(s) : "Sender not on file"} · ${network}`, title: `${s ? `Sender ${s}` : "Sender not on file"}. Transaction ${receipt.txHash}.`, address: !!s };
}

/**
 * B294: the transfer a transfer-level exception names (match.ts writes its id as EX-txHash-logIndex, with no invoice).
 * Only a guess at the key: the caller must find exactly one stored transfer with it, and an invoice's exception is never read this way.
 */
export function transferOf(id: string): { txHash: string; logIndex: number } | null {
  const x = /^EX-(?!UR-)(.+)-(\d+)$/.exec(id);
  return x ? { txHash: x[1], logIndex: Number(x[2]) } : null;
}

export function receiptOf(id: string): { network: string; txHash: string; logIndex: number } | null {
  const x = /^EX-UR-([a-z0-9_]+)-(.+)-(\d+)$/.exec(id);
  return x ? { network: x[1], txHash: x[2], logIndex: Number(x[3]) } : null;
}
