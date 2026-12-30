/**
 * B273 (v4 M4 demo mode, PROGRESS "RP Guided demo tour"): the short guided path a visitor follows in the sample
 * company (the public "Explore the demo workspace"). B276: a journal stop, so the tour shows the accounting side the
 * brief's one-line promise names ("syncs the result to the accounting system"). Each stop is a real page of the same workspace with a filter,
 * never a hard-coded record id, so it keeps working when the sample company is rebuilt. Pure: no I/O.
 */
export const POISONING_TYPE = "M1.identity.address_poisoning";

export type TourStop = { key: string; title: string; what: string; href: string; cta: string };

const q = (path: string, params: Record<string, string | undefined>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) u.set(k, v);
  const s = u.toString();
  return s ? `${path}?${s}` : path;
};

/** The stops, in order. `entityId` / `month` are the Overview's own picks, so the stops show the same books. */
export function sampleTour(at: { entityId?: string; month?: string }): TourStop[] {
  const scope = { entity: at.entityId };
  return [
    { key: "matched", title: "A matched payment, end to end", cta: "Open matched payments",
      what: "Open any row to see its trail: chain event, normalised transfer, match with its confidence and reason, journal entry and accounting sync.",
      href: q("/control/merchant/payments", { ...scope, result: "matched" }) },
    { key: "exceptions", title: "What Clearline could not match", cta: "Open the exception queue",
      what: "Underpayments, overpayments, wrong token or network, duplicates and unknown senders, each with an owner, an age and a suggested next step.",
      href: q("/control/merchant/exceptions", scope) },
    { key: "poisoning", title: "A look-alike address caught", cta: "Open the look-alike case",
      what: "A tiny transfer from an address that starts and ends like a real payer's. Clearline flags it and never counts it as payment.",
      href: q("/control/merchant/exceptions", { status: "all", type: POISONING_TYPE }) },
    { key: "workbench", title: "Reconcile by hand", cta: "Open the workbench",
      what: "Unmatched payments beside open invoices, with suggestions and the tolerance in use. In the public demo nothing you pick is saved.",
      href: "/control/merchant/reconciliation" },
    { key: "journal", title: "The entries for your books", cta: "Open the journal",
      what: "Each match becomes a balanced journal entry, debits and credits, ready for Xero. Sending it waits for an approval and is off in the demo: nothing is posted.",
      href: q("/control/merchant/journal", scope) },
    { key: "report", title: "The month for your auditor", cta: "Open the reconciliation report",
      what: "The month's reconciliation report, then the evidence pack (PDF and CSV) and the tamper-evident audit log.",
      href: q("/control/merchant/month-end", { ...scope, month: at.month }) },
    { key: "wallet", title: "Try a real wallet", cta: "Try a real wallet",
      what: "Paste any public wallet address and see its real stablecoin transfers read from the chain. Read only: Clearline never holds keys or moves funds.",
      href: "/control/merchant/wallets/try" },
  ];
}
