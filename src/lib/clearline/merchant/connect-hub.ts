/**
 * Step 10 (spec §9 left nav "Connect", §10 screen 7): one page that gathers where data comes in, built from the pages
 * that already do the work (no second copy of any form). Pure: which cards a role sees, each with the page that does it
 * and who may act there. Permissions are the server's own names (authz.ts), passed in as a predicate.
 * Every href must be a page the pilot deployment serves (the Connect page exists only there): no /clearline/ links, which
 * a pilot answers 404 (tests/connect-hub.test.ts checks each card against deploymentGate; DECISIONS B35).
 */

export type Permission = "manage_members" | "read";

export interface ConnectCard { id: string; title: string; what: string; href: string; action: string; who: string }

const CARDS: readonly (ConnectCard & { needs: Permission; adminUnscoped?: boolean; setupOnly?: boolean; offchainOnly?: boolean })[] = [
  // B79 (was B38): the Wallets screen lists the addresses, so the card opens it.
  { id: "wallets", title: "Wallets", what: "The addresses Clearline reads: the wallets on your list, and each order's deposit address from your provider report. Read only: Clearline never holds keys or moves money.",
    href: "/control/merchant/wallets", action: "Open Wallets", who: "An Admin lists wallets during setup; everyone sees them", needs: "read" },
  { id: "files", title: "Provider reports, bank statements and invoices", what: "Upload a file: Clearline detects the format, you map its columns once, read the validation report, then confirm.",
    href: "/control/merchant/uploads", action: "Open Uploads", who: "Finance and Payment Ops upload; everyone reads the list", needs: "read" },
  // B246: custodian and exchange history files (B239) are uploaded on Wallets > Custodian, which an Auditor does not see
  { id: "offchain", title: "Custodian and exchange files", what: "Upload a custodian's or exchange's transaction history as a CSV. Clearline checks each movement against the chain; no key or API access is asked for.",
    href: "/control/merchant/wallets?tab=custodian", action: "Open Wallets, Custodian", who: "Finance and Payment Ops upload; everyone but an Auditor reads them", needs: "read", offchainOnly: true },
  { id: "xero", title: "Accounting system", what: "Connect Xero or QuickBooks Online to read sales invoices and payments. Posting stays off unless the server turns it on and an Approver approves.",
    href: "/control/merchant/ledger", action: "Open Ledger connections", who: "An Admin connects; everyone sees the connection", needs: "read" },
  { id: "posting-rules", title: "Chart of accounts and posting rules", what: "Which account each kind of entry uses, and the signed version of the rules.",
    href: "/control/merchant/posting-rules", action: "Open Posting rules", who: "Readable by everyone; signed by an Admin", needs: "read" },
  { id: "policy", title: "Matching policy", what: "Tolerance and the auto-match rule for each entity.",
    href: "/control/merchant/settings?tab=rules", action: "Open Settings", who: "Readable by everyone", needs: "read" },
];

/**
 * `setup`: this deployment offers the Setup page (merchant-nav.ts shows it under the same condition). `offchain`: the
 * member may see Wallets > Custodian (every role but an Auditor, as the Wallets page decides); left out, it is shown.
 */
export function connectCards(can: (p: Permission) => boolean, opts: { unscoped: boolean; setup: boolean; offchain?: boolean }): ConnectCard[] {
  return CARDS.filter((c) => can(c.needs) && (!c.adminUnscoped || opts.unscoped) && (!c.setupOnly || opts.setup) && (!c.offchainOnly || opts.offchain !== false))
    .map(({ needs: _n, adminUnscoped: _a, setupOnly: _s, offchainOnly: _o, ...c }) => c);
}
