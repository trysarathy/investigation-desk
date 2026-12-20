/**
 * D4 (v3 §9): the right evidence drawer on /control tables. Pure helpers, no React, no database (decision B53).
 * - The drawer is URL-addressable: `?evidence=<orderId>` on the page that shows the table, plus a `#ev-<orderId>`
 *   fragment so the full-page load lands back on the same row (the table keeps its position). Closing drops only the
 *   `evidence` parameter and keeps every other filter.
 * - Match reasons are the engine's own stored history: a pass is "+", a fail is "−", a note is "·". Nothing is
 *   added that the engine did not record.
 */
export type Query = Record<string, string | string[] | undefined>;

export const rowAnchor = (orderId: string) => `ev-${orderId.replace(/[^A-Za-z0-9_-]/g, "_")}`;

function keep(q: Query): URLSearchParams {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (k === "evidence" || v === undefined) continue;
    for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
  }
  return p;
}

export function drawerHref(path: string, q: Query, orderId: string): string {
  const p = keep(q);
  p.set("evidence", orderId);
  return `${path}?${p.toString()}#${rowAnchor(orderId)}`;
}

export function closeDrawerHref(path: string, q: Query, orderId: string): string {
  const s = keep(q).toString();
  return `${path}${s ? `?${s}` : ""}#${rowAnchor(orderId)}`;
}

export interface Reason { sign: "+" | "−" | "·"; text: string }

export function matchReasons(history: readonly { outcome: string; detail: string }[]): Reason[] {
  return history.filter((h) => h.detail).map((h) => ({ sign: h.outcome === "pass" ? "+" : h.outcome === "fail" ? "−" : "·", text: h.detail }));
}
