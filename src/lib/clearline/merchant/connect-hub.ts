/**
 * Step 10 (spec §9 left nav "Connect", §10 screen 7): one page that gathers where data comes in, built from the pages
 * that already do the work (no second copy of any form). Pure: which cards a role sees, each with the page that does it
 * and who may act there. Permissions are the server's own names (authz.ts), passed in as a predicate.
 * Every href must be a page the pilot deployment serves (the Connect page exists only there): no /clearline/ links, which
 * a pilot answers 404 (tests/connect-hub.test.ts checks each card against deploymentGate; DECISIONS B35).
 */

export type Permission = "manage_members" | "read";

export interface ConnectCard { id: string; title: string; what: string; href: string; action: string; who: string }

const CARDS: readonly (ConnectCard & { needs: Permission; adminUnscoped?: boolean; setupOnly?: boolean })[] = [
  // B38: there is no wallet list to fill in; the addresses arrive with the provider report, so the card opens Uploads.
  { id: "wallets", title: "Wallets", what: "The receiving addresses Clearline reads come in with your provider report: each order's deposit address (Ethereum and Tron, USDT and USDC). There is no separate wallet list to fill in yet. Read only: Clearline never holds keys or moves money.",
    href: "/control/merchant/uploads", action: "Upload a provider report", who: "Finance and Payment Ops upload; everyone sees which addresses were read", needs: "read" },
  { id: "files", title: "Provider reports, bank statements and invoices", what: "Upload a file: Clearline detects the format, you map its columns once, read the validation report, then confirm.",
    href: "/control/merchant/uploads", action: "Open Uploads", who: "Finance and Payment Ops upload; everyone reads the list", needs: "read" },
  { id: "xero", title: "Accounting system", what: "Connect Xero or QuickBooks Online to read sales invoices and payments. Posting stays off unless the server turns it on and an Approver approves.",
    href: "/control/merchant/ledger", action: "Open Ledger connections", who: "An Admin connects; everyone sees the connection", needs: "read" },
  { id: "posting-rules", title: "Chart of accounts and posting rules", what: "Which account each kind of entry uses, and the signed version of the rules.",
    href: "/control/merchant/posting-rules", action: "Open Posting rules", who: "Readable by everyone; signed by an Admin", needs: "read" },
  { id: "policy", title: "Matching policy", what: "Tolerance and the auto-match rule for each entity.",
    href: "/control/merchant/settings?tab=rules", action: "Open Settings", who: "Readable by everyone", needs: "read" },
];

/** `setup`: this deployment offers the Setup page (merchant-nav.ts shows it under the same condition). */
export function connectCards(can: (p: Permission) => boolean, opts: { unscoped: boolean; setup: boolean }): ConnectCard[] {
  return CARDS.filter((c) => can(c.needs) && (!c.adminUnscoped || opts.unscoped) && (!c.setupOnly || opts.setup)).map(({ needs: _n, adminUnscoped: _a, setupOnly: _s, ...c }) => c);
}
