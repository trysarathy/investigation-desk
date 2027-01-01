/**
 * v4 M5 (mockup 07-developers): the events a person can choose today, and what each try's result reads as. No I/O, safe in
 * the browser (webhooks.ts signs, so it is not). sync.completed is sent when a write into Xero finishes (M6, B125).
 */
export const WEBHOOK_EVENT_HELP = {
  "payment.matched": "A run, or two people, matched a payment to its invoice",
  "exception.created": "A run found something that needs a person",
  "sync.completed": "A posting, draft journal or reversal in Xero finished",
} as const;

const ERRORS: Record<string, string> = {
  timeout: "No answer in 5 s", dns_failed: "Name not found", address_refused: "Not a public address", network_error: "Could not connect", signing_failed: "Could not be signed",
};
/** "200 · 84 ms", "503" or the reason there was no answer. */
export const tryResult = (t: { status: number | null; error: string | null; ms: number }): string =>
  t.status === null ? ERRORS[t.error ?? ""] ?? "Not sent" : t.status >= 200 && t.status < 300 ? `${t.status} · ${t.ms} ms` : String(t.status);
export const tryOk = (t: { status: number | null }): boolean => t.status !== null && t.status >= 200 && t.status < 300;
/** "99.6%" of the tries in the last 24 hours; null when there were none, and never rounded up to 100%. */
export function successRate(ok: number, tries: number): string | null {
  if (!tries) return null;
  const tenths = Math.floor((ok * 1000) / tries);
  return `${tenths % 10 ? (tenths / 10).toFixed(1) : tenths / 10}%`;
}
/** "ops…/clearline", as in the mockup: the first part of the host and the last part of the address. */
export function shortEndpoint(url: string): string {
  const u = new URL(url), last = u.pathname.split("/").filter(Boolean).at(-1), cut = (x: string, n: number) => (x.length > n ? `${x.slice(0, n - 1)}…` : x);
  return `${cut(u.hostname.split(".")[0], 12)}…${last ? `/${cut(last, 12)}` : ""}`;
}

/**
 * B306 (mockup 07-developers, Recent deliveries: "10:14:31" on one line under "last 1 hour"): when every try listed
 * happened on the same UTC day, that day is said once in the card head and each row shows only its time; when the
 * tries span days, each row keeps its day, on the same line as its time. Returns that one day (YYYY-MM-DD) or null.
 */
export function deliveriesDay(tries: readonly { at: string }[]): string | null {
  const days = new Set(tries.map((t) => t.at.slice(0, 10)));
  return days.size === 1 ? [...days][0] : null;
}

/**
 * The card head's words: how many tries the retry log holds (B381: all of them, not only the newest listed; `total`
 * defaults to the list), "3 tries · 19 Dec 2026, UTC" when the listed ones share a day, else "3 tries · UTC".
 */
export function deliveriesHead(tries: readonly { at: string }[], waiting = 0, total = tries.length): string {
  const one = deliveriesDay(tries);
  const day = one ? `${new Date(`${one}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}, UTC` : "UTC";
  return `${waiting ? `${waiting} waiting · ` : ""}${total ? `${total.toLocaleString("en-GB")} ${total === 1 ? "try" : "tries"} · ` : ""}${day}`;
}

/** One try of the retry log, as the server reads it for the file (src/server/webhooks.ts). */
export interface WebhookTryEntry { at: string; event: string; endpointId: string; url: string; deliveryId: string; attempt: number; status: number | null; error: string | null; ms: number; state: string; nextAt: string | null }
export const WEBHOOK_TRIES_CSV_HEADER = ["time_utc", "event", "endpoint", "endpoint_id", "delivery_id", "attempt", "http_status", "result", "duration_ms", "delivery_state", "next_try_utc"] as const;
/**
 * Developers > Recent deliveries "Export CSV" (B143): every try of the retry log, newest first, the time in full UTC. The
 * endpoint is the short form the screen shows plus its id, never the full address: a customer's address can carry a
 * token in its path or query, and a file travels further than the screen. Cells are made safe for a spreadsheet by the caller.
 */
export function webhookTriesCsvRows(rows: readonly WebhookTryEntry[]): string[][] {
  return [[...WEBHOOK_TRIES_CSV_HEADER], ...rows.map((r) => [r.at, r.event, shortEndpoint(r.url), r.endpointId, r.deliveryId, String(r.attempt), r.status === null ? "" : String(r.status), tryResult(r), String(r.ms), r.state, r.nextAt ?? ""])];
}
