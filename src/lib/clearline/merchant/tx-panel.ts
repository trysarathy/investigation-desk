/**
 * v4 M3b (03-transaction-detail-dark): the detail panel beside the Transactions list. Pure helpers, no I/O.
 * - URL-addressable: `?open=<order>&tab=<tab>` on the list, plus `#tx-<order>` so the full-page load lands on the same
 *   row. Closing drops only `open` and `tab`; every filter stays.
 * - Raw shows the transfer record exactly as Clearline stored it.
 *   The chain's own log is shown apart, where the continuous reader keeps one (src/server/chain-logs.ts).
 */
export type Query = Record<string, string | string[] | undefined>;

export const TX_TABS = [
  { id: "details", label: "Details" }, { id: "lineage", label: "Lineage" }, { id: "match", label: "Match" },
  { id: "activity", label: "Activity" }, { id: "raw", label: "Raw" },
] as const;
export type TxTab = (typeof TX_TABS)[number]["id"];

/** Lineage is the first thing shown (the mockup); an unknown tab in an old link falls back to it. */
export const txTabOf = (v: string | undefined): TxTab => TX_TABS.find((t) => t.id === v)?.id ?? "lineage";

export const txRowAnchor = (orderId: string) => `tx-${orderId.replace(/[^A-Za-z0-9_-]/g, "_")}`;

const PATH = "/control/merchant/payments";
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function listParams(q: Query): URLSearchParams {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) { const x = first(v); if (x && k !== "open" && k !== "tab") p.set(k, x); }
  return p;
}

export function txPanelHref(q: Query, orderId: string, tab?: TxTab): string {
  const p = listParams(q);
  p.set("open", orderId);
  if (tab && tab !== "lineage") p.set("tab", tab);
  return `${PATH}?${p.toString()}#${txRowAnchor(orderId)}`;
}

export function txCloseHref(q: Query, orderId: string): string {
  const s = listParams(q).toString();
  return `${PATH}${s ? `?${s}` : ""}#${txRowAnchor(orderId)}`;
}

/** The engine's own recorded steps: passed, failed or a note. Nothing is added that it did not record. */
export interface MatchStep { sign: "+" | "−" | "·"; word: "Passed" | "Failed" | "Note"; text: string }
export function matchSteps(history: readonly { outcome: string; detail: string }[]): MatchStep[] {
  return history.filter((h) => h.detail).map((h) => (h.outcome === "pass" ? { sign: "+", word: "Passed", text: h.detail }
    : h.outcome === "fail" ? { sign: "−", word: "Failed", text: h.detail } : { sign: "·", word: "Note", text: h.detail }));
}

/**
 * B223 (mockup 03 "2,487.60 USDT from Lumen Retail" with the invoice as a chip): the title names who paid only when the
 * engine matched the transfer to this invoice and a source names the invoice's customer. Otherwise it keeps naming the
 * invoice ("for INV-…"), so an unmatched or doubtful transfer is never said to come from a customer.
 */
export const PANEL_NAMES_PAYER = new Set(["matched", "matched_with_difference"]);
export const titleTail = (customer: string | null | undefined, orderId: string, decision: string) =>
  customer?.trim() && PANEL_NAMES_PAYER.has(decision) ? `from ${customer.trim()}` : `for ${orderId}`;
export const panelNamesPayer = (customer: string | null | undefined, decision: string) => titleTail(customer, "", decision).startsWith("from ");

export interface PanelAction { label: string; href: string; primary: boolean; testId: string }

/**
 * B231 (mockup 03 "Approve write-off 9.91… · Request top-up · Reassign" under the lineage): the panel's buttons.
 * Each one opens the place where that work already happens, so the panel itself never changes anything:
 * - an open exception and a role that may work it: "Propose a resolution…" (a write-off or any other resolution,
 *   approved by a second person) and "Assign" / "Reassign", both on the exception page, then "Open full payment";
 * - an open exception otherwise (a reader, the public demo): "Open exception", then "Open full payment";
 * - no open exception: "Open full payment".
 * There is no "Request top-up": Clearline does not contact customers (it is read-only), so it offers no such action.
 */
export function panelActions(x: { orderId: string; openException: { id: string; ownerUserId: string | null } | null; mayInvestigate: boolean }): PanelAction[] {
  const full = { label: "Open full payment", href: `${PATH}/${encodeURIComponent(x.orderId)}`, testId: "tx-panel-full" };
  const e = x.openException;
  if (!e) return [{ ...full, primary: true }];
  const ex = `/control/merchant/exceptions/${encodeURIComponent(e.id)}`;
  if (!x.mayInvestigate) return [{ label: "Open exception", href: ex, primary: true, testId: "tx-panel-exception" }, { ...full, primary: false }];
  return [
    { label: "Propose a resolution…", href: `${ex}#act`, primary: true, testId: "tx-panel-propose" },
    { label: e.ownerUserId ? "Reassign" : "Assign", href: `${ex}#assign`, primary: false, testId: "tx-panel-assign" },
    { ...full, primary: false },
  ];
}
