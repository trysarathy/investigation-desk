import { paymentName } from "./receipt";

/** Words of the Approvals screen, shared by the page and its "Export CSV" (B146) so the file says what the screen says. */

/** "Write-off SGD 12.00", "Allocation of payment …", "Exchange rate USDC/SGD", "Reverse in Xero: JP-…" or "Resolution of EX-…". */
export const approvalTitle = (r: { kind: string; amount: string | null; subjectId: string; payload?: unknown }) =>
  r.kind === "merchant_writeoff" ? `Write-off ${r.amount ?? ""}` : r.kind === "merchant_allocation" ? `Allocation of ${paymentName(r.subjectId).startsWith("transaction ") ? "" : "payment "}${paymentName(r.subjectId)}` : r.kind === "merchant_rate" ? `Exchange rate ${/[A-Z]{3,4}\/[A-Z]{3}/.exec(r.subjectId)?.[0] ?? ""}` : r.kind === "ledger_reversal" ? `Reverse in Xero: ${(r.payload as { proposalId?: string } | undefined)?.proposalId ?? "journal"}` : `Resolution of ${r.subjectId}`;

/** The "Request" cell of the Decided and superseded table. */
export const approvalRequestLabel = (r: { kind: string; amount: string | null; subjectId: string; payload?: unknown; version: number }) =>
  `${r.kind === "merchant_resolution" ? `Resolution ${r.subjectId}` : approvalTitle(r)} v${r.version}`;

export interface ApprovalCsvInput {
  id: string; kind: string; subjectId: string; version: number; status: string; requestedByName: string; payloadSha256: string; payload?: unknown;
  amount: string | null; createdAt: string; closedAt: string | null;
  decisions: readonly { decision: string; by: string; reason: string; at: string }[];
  statement: { signed: boolean; valid: string | null; keyId: string | null; secondFactorVerifiedAt: string | null } | null;
}

export const APPROVALS_CSV_HEADER = [
  "prepared_utc", "closed_utc", "request", "kind", "subject", "version", "status", "prepared_by", "decision", "decided_by", "decided_utc", "reason",
  "approval_statement", "second_factor_utc", "payload_sha256", "request_id",
] as const;

/** "Signed, signature valid (key k1)", "Recorded, unsigned" or "" when no statement was stored, as the screen says it. */
export function statementLabel(st: ApprovalCsvInput["statement"]): string {
  if (!st) return "";
  if (!st.signed) return "Recorded, unsigned (no signing key configured)";
  return `Signed, ${st.valid === "valid" ? "signature valid" : `signature ${st.valid?.replace(/_/g, " ") ?? "not checked"}`}${st.keyId ? ` (key ${st.keyId})` : ""}`;
}

/**
 * Approvals "Export CSV" (B146): the decided and superseded requests in the order given (newest first, as the screen
 * lists them), one row per request, with who prepared it, who decided it, when, the reason, the approval statement and
 * the SHA-256 of the exact version decided, so an auditor can see the maker-checker trail. A request a newer version
 * replaced has no decision ("Superseded"). Cells are made safe for a spreadsheet by the caller (draftCell).
 */
export function approvalsCsvRows(reqs: readonly ApprovalCsvInput[]): string[][] {
  return [[...APPROVALS_CSV_HEADER], ...reqs.map((r) => {
    const d = r.decisions.at(-1);
    return [
      r.createdAt, r.closedAt ?? "", approvalRequestLabel(r), r.kind, r.subjectId, String(r.version), r.status, r.requestedByName,
      d ? (d.decision === "approve" ? "Approved" : "Rejected") : "No decision (a newer version replaced it)", d?.by ?? "", d?.at ?? "", d?.reason ?? "",
      statementLabel(r.statement), r.statement?.secondFactorVerifiedAt ?? "", r.payloadSha256, r.id,
    ];
  })];
}

export const WAITING_APPROVALS_CSV_HEADER = ["prepared_utc", "request", "kind", "subject", "version", "prepared_by", "payment", "payload_sha256", "request_id"] as const;

/**
 * B263: Approvals > "Awaiting a decision" Export CSV: the requests still waiting for a second person, in the order the
 * screen lists them, with who prepared each, the payment it touches and the SHA-256 of the exact version waiting, so the
 * approver can check the version they decide against the file. No decision columns: nothing is decided yet. Cells are
 * made safe for a spreadsheet by the caller (draftCell).
 */
export function waitingApprovalsCsvRows(reqs: readonly (ApprovalCsvInput & { orderId?: string | null })[]): string[][] {
  return [[...WAITING_APPROVALS_CSV_HEADER], ...reqs.map((r) => [
    r.createdAt, approvalRequestLabel(r), r.kind, r.subjectId, String(r.version), r.requestedByName, r.orderId ?? "", r.payloadSha256, r.id,
  ])];
}

export const WRITEOFFS_TO_SUBMIT_CSV_HEADER = ["writeoff", "payment", "amount", "currency", "state"] as const;

/**
 * B264: Approvals > "Write-offs proposed by the engine, not yet submitted" Export CSV: the engine's write-offs nobody has
 * sent for approval yet, in the screen's order, with the amount as an exact decimal of the stored minor units in the
 * write-off's own currency (`decimals` from FIAT_DECIMALS, never a float). Cells are made safe by the caller (draftCell).
 */
export function writeoffsToSubmitCsvRows(ws: readonly { id: string; orderId: string; amountMinor: string; currency: string }[], decimal: (minor: string, currency: string) => string): string[][] {
  return [[...WRITEOFFS_TO_SUBMIT_CSV_HEADER], ...ws.map((w) => [w.id, w.orderId, decimal(w.amountMinor, w.currency), w.currency, "Proposed by the engine, not submitted"])];
}
