/** One row of an exception's "Resolution requests" table, as the exception page holds it (B161). */
export interface ExceptionRequestCsvInput {
  version: number;
  status: string;
  requestedByName: string | null;
  createdAt: string;
  payloadSha256: string;
  decisions: readonly { decision: string; by: string | null; reason: string; at: string }[];
}

export const EXCEPTION_REQUESTS_CSV_HEADER = ["exception", "version", "status", "proposed_by", "proposed_at_utc", "payload_sha256", "decision", "decided_by", "decided_at_utc", "reason"] as const;

/**
 * Exception page > "Resolution requests" "Export CSV" (B161): one row per decision on a request, or one row with empty
 * decision cells while a request has none, in the screen's order (newest version first). Times as UTC ISO 8601, the
 * person's name as the screen writes it ("A former member" for someone who left), the full SHA-256 the screen shortens,
 * and "Approved" / "Rejected" as the screen says them. Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function exceptionRequestsCsvRows(exceptionId: string, rows: readonly ExceptionRequestCsvInput[]): string[][] {
  const out: string[][] = [[...EXCEPTION_REQUESTS_CSV_HEADER]];
  for (const r of rows) {
    const head = [exceptionId, `v${r.version}`, r.status, r.requestedByName ?? "", new Date(r.createdAt).toISOString(), r.payloadSha256];
    if (r.decisions.length === 0) out.push([...head, "", "", "", ""]);
    for (const d of r.decisions) out.push([...head, d.decision === "approve" ? "Approved" : "Rejected", d.by ?? "", new Date(d.at).toISOString(), d.reason]);
  }
  return out;
}
