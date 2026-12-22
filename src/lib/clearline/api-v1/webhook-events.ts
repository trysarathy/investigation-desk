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
