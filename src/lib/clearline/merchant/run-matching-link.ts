/**
 * B225 (mockup 02-transactions, "Run matching" beside "Export CSV"): the Transactions header links to where a run is
 * started, the Runs page, which already holds each entity's "Run reconciliation" with its live progress, so there is
 * one place to start a run and one set of rules for who may. Only Payment Operations and Finance may run
 * (`merchant_reconcile`), so the button is left out for everyone else, the read-only demo visitor (a viewer) included.
 * With one entity it lands on that entity's card; with several, on the Daily schedule section that lists them all.
 */
export function runMatchingHref(mayRun: boolean, entityIds: readonly string[]): string | null {
  if (!mayRun || entityIds.length === 0) return null;
  return entityIds.length === 1 ? `/control/merchant/runs#sch-${encodeURIComponent(entityIds[0]!)}` : "/control/merchant/runs#schedule-h";
}
