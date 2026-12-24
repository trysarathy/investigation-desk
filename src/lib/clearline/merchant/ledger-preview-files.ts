/**
 * B167 (M6, Ledger > "Posting preview"): the files that take the previewed journals into a ledger by hand. While posting
 * to Xero is off (the live app today, until the founder's F2 sign-off) or the posting rules are unsigned, the screen says
 * "use the accounting export file", but it linked to none: a dead end. These are the existing exports (same reads, role
 * rule and audit as on Journal and Month-end), scoped to the entity and month the preview shows. Files only: nothing posts.
 */
export interface LedgerPreviewFile { id: string; href: string; label: string; note: string }

const q = (entity: string, month: string) => `entity=${encodeURIComponent(entity)}&month=${encodeURIComponent(month)}`;

export function ledgerPreviewFiles(entity: string, month: string): LedgerPreviewFile[] {
  return [
    { id: "journal-lines", href: `/api/control/merchant/exports/journal-lines?${q(entity, month)}`, label: "Journal lines (CSV)",
      note: "every journal line dated this month, each with its status" },
    { id: "xero-draft", href: `/api/control/merchant/exports/journal-draft?${q(entity, month)}&tool=xero`, label: "Xero manual journal (CSV)",
      note: "journals whose reconciliation is approved, in Xero's import layout" }, // xeroExportable
    { id: "quickbooks-draft", href: `/api/control/merchant/exports/journal-draft?${q(entity, month)}&tool=quickbooks`, label: "QuickBooks journal (CSV)",
      note: "proposed journals, not yet approved, in QuickBooks' import layout" }, // draftable
  ];
}
