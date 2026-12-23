/** Words of the Ledger screen's "Posting log", shared by the page and its "Export CSV" (B145) so the file says what the screen says. */

export type PostingTone = "ok" | "amber" | "warn" | "plain";
export const POSTING_STATUS: Record<string, { label: string; tone: PostingTone }> = {
  posted: { label: "Posted", tone: "ok" }, sending: { label: "Sending", tone: "amber" }, refused: { label: "Not posted", tone: "warn" },
  failed: { label: "Failed", tone: "warn" }, partly_posted: { label: "Partly posted", tone: "warn" }, reversed: { label: "Reversed in Xero", tone: "plain" },
};

export interface PostingCsvInput {
  id: string; proposalId: string; entityId: string; status: string; errorCode: string | null; error: string | null; attempts: number;
  postingRulesVersion: string | null; updatedAt: string; postedAt: string | null; reversedAt: string | null;
  parts: readonly { kind: string; ref: string; amount: string; externalId: string | null }[];
  reversal: readonly unknown[];
}

/** One record Clearline wrote (or tried to write) to Xero, in the screen's words: "Payment of INV-7 120.00: <Xero id>". */
export function postingPartLabel(p: PostingCsvInput["parts"][number]): string {
  return `${p.kind === "payment" ? `Payment of ${p.ref}` : "Manual journal (draft in Xero)"} ${p.amount}: ${p.externalId ?? "not yet"}`;
}

export const POSTINGS_CSV_HEADER = [
  "last_change_utc", "entity", "journal", "status", "in_xero", "records_in_xero", "taken_back", "why_not_posted", "error_code",
  "tries", "posting_rules_version", "posted_utc", "reversed_utc", "posting_id",
] as const;

/**
 * Ledger > Posting log "Export CSV" (B145): one row per posting, in the order given (last change first, as the screen
 * lists them), with the screen's status words and its "In Xero" cell (records joined by " | "), the Xero ids, the number
 * of records taken back, the plain-English reason and its code, and the ids a reviewer needs to tie a row to the audit
 * log. Never a token or a request body. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function postingsCsvRows(postings: readonly PostingCsvInput[]): string[][] {
  return [[...POSTINGS_CSV_HEADER], ...postings.map((x) => {
    const written = x.parts.filter((p) => p.externalId).length;
    return [
      x.updatedAt, x.entityId, x.proposalId, POSTING_STATUS[x.status]?.label ?? x.status, x.parts.length ? x.parts.map(postingPartLabel).join(" | ") : "Nothing",
      String(written), x.reversal.length ? `${x.reversal.length} of ${written}` : "", x.error ?? "", x.errorCode ?? "",
      String(x.attempts), x.postingRulesVersion ?? "", x.postedAt ?? "", x.reversedAt ?? "", x.id,
    ];
  })];
}
