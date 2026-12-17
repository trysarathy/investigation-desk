/**
 * Step 10 (spec §9 left nav "Connect", §10 screen 7): one page that gathers where data comes in, built from the pages
 * that already do the work (no second copy of any form). Pure: which cards a role sees, each with the page that does it
 * and who may act there. Permissions are the server's own names (authz.ts), passed in as a predicate.
 */

export type Permission = "manage_members" | "read";

export interface ConnectCard { id: string; title: string; what: string; href: string; action: string; who: string }

const CARDS: readonly (ConnectCard & { needs: Permission; adminUnscoped?: boolean; setupOnly?: boolean })[] = [
  { id: "wallets", title: "Wallets", what: "The receiving addresses Clearline reads (Ethereum and Tron, USDT and USDC). Read only: Clearline never holds keys or moves money.",
    href: "/control/merchant/setup", action: "Add or change wallets in Setup", who: "An Admin with access to every entity", needs: "manage_members", adminUnscoped: true, setupOnly: true },
  { id: "wallet-check", title: "Check a wallet first", what: "Paste addresses to see which network and stablecoins each one is, before you add it.",
    href: "/clearline/first-close", action: "Open First close", who: "Anyone in the organisation", needs: "read" },
  { id: "files", title: "Provider reports, bank statements and invoices", what: "Upload a file: Clearline detects the format, you map its columns once, read the validation report, then confirm.",
    href: "/control/merchant/uploads", action: "Open Uploads", who: "Finance and Payment Ops upload; everyone reads the list", needs: "read" },
  { id: "xero", title: "Accounting system", what: "Connect Xero or QuickBooks Online to read sales invoices and payments. Posting stays off unless the server turns it on and an Approver approves.",
    href: "/control/merchant/ledger", action: "Open Ledger connections", who: "An Admin connects; everyone sees the connection", needs: "read" },
  { id: "posting-rules", title: "Chart of accounts and posting rules", what: "Which account each kind of entry uses, and the signed version of the rules.",
    href: "/control/merchant/posting-rules", action: "Open Posting rules", who: "Readable by everyone; signed by an Admin", needs: "read" },
  { id: "policy", title: "Matching policy", what: "Tolerance and the auto-match rule for each entity.",
    href: "/control/merchant/settings", action: "Open Settings", who: "Readable by everyone", needs: "read" },
];

/** `setup`: this deployment offers the Setup page (merchant-nav.ts shows it under the same condition). */
export function connectCards(can: (p: Permission) => boolean, opts: { unscoped: boolean; setup: boolean }): ConnectCard[] {
  return CARDS.filter((c) => can(c.needs) && (!c.adminUnscoped || opts.unscoped) && (!c.setupOnly || opts.setup)).map(({ needs: _n, adminUnscoped: _a, setupOnly: _s, ...c }) => c);
}
