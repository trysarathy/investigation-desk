/**
 * v4 brief §9 "A Security page: read-only design, data handled, encryption, roadmap to SOC 2" (B247): the fixed words
 * of the workspace page "How Clearline handles your data" (/control/merchant/data-security). Pure text, kept in step
 * with docs/SECURITY.md (tests/data-handling.test.ts). The encryption lines on that page are NOT here: they are read
 * live from the server's configuration by securityStatus (security-status.ts), the same lines the Admin page shows.
 * Nothing here claims a certification, an audit or a date: there is none (docs/SECURITY.md "Not built yet").
 */

/** What Clearline can and cannot do. Every line is true of the code: there is no signing or sending path at all. */
export const READ_ONLY_FACTS: readonly string[] = [
  "Clearline never holds private keys or seed phrases, and never asks for them.",
  "It never signs a transaction and never moves money or tokens.",
  "It reads public blockchain data for the wallet addresses you add, through read-only calls.",
  "Your accounting system is read for invoices. Writing to it (posting a journal) is off, and even when it is turned on, every post needs an Approver's approval and can be reversed from Clearline.",
];

export interface DataKind { what: string; why: string; where: string }

/** The kinds of data a workspace holds, why, and where a member sees them. No personal data beyond what is listed. */
export const DATA_HANDLED: readonly DataKind[] = [
  { what: "Wallet addresses and their labels", why: "To read the payments those wallets receive", where: "Wallets" },
  { what: "Public on-chain transfers to those wallets", why: "To prove which payment settled which invoice", where: "Transactions" },
  { what: "Invoices and expected payments (customer name, amount, reference, due date)", why: "To match each payment to what it pays", where: "Invoices" },
  { what: "Files you upload (payment provider, bank, custodian and exchange exports)", why: "To match payments that are not on chain, or to check those that are", where: "Uploads and Wallets › Custodian" },
  { what: "The accounting connection's access, sealed by Clearline", why: "To read invoices from your accounting system", where: "Integrations" },
  { what: "Members' names, e-mail addresses and roles", why: "To sign people in and record who did what", where: "Settings › Members & roles" },
  { what: "The audit history: who did what and when", why: "So every change can be checked later", where: "Settings › Audit log (Admins)" },
];

/** What a SOC 2 auditor looks at that is already built. Facts, not a claim of compliance. */
export const CONTROLS_BUILT: readonly string[] = [
  "Roles (Admin, Finance, Approver, read-only Auditor), checked by the server and by row-level security in the database.",
  "Four-eyes approvals: nobody approves their own request.",
  "Second factor required for Admins and Approvers.",
  "Audit history chained by SHA-256, with an \"Audit log verified\" check.",
  "Uploaded files deleted after the organisation's retention period, with proof under Settings.",
];

/** The honest SOC 2 position. The timing of an audit is the founder's decision (docs/PROGRESS.md "Blocked on founder"). */
export const SOC2_STATUS = "Clearline has not been audited and has no SOC 2 report. When an audit is planned, its date will be shown here.";
