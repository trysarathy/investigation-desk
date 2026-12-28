import { describe, expect, it } from "vitest";
import { APPROVALS_CSV_HEADER, WAITING_APPROVALS_CSV_HEADER, approvalRequestLabel, approvalsCsvRows, statementLabel, waitingApprovalsCsvRows, writeoffsToSubmitCsvRows, WRITEOFFS_TO_SUBMIT_CSV_HEADER, type ApprovalCsvInput } from "../src/lib/clearline/merchant/approvals-view";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

/** B146: Approvals "Export CSV". Fictional requests and people only. */
const req = (o: Partial<ApprovalCsvInput>): ApprovalCsvInput => ({
  id: "ar-1", kind: "merchant_writeoff", subjectId: "WO-1", version: 1, status: "approved", requestedByName: "Fin One (fictional)", payloadSha256: "a".repeat(64),
  amount: "SGD 12.00", createdAt: "2026-12-21T02:00:00.000Z", closedAt: "2026-12-21T03:00:00.000Z",
  decisions: [{ decision: "approve", by: "Appr One (fictional)", reason: "Within policy.", at: "2026-12-21T03:00:00.000Z" }], statement: null, ...o,
});

describe("approvals CSV", () => {
  it("lists requests in the order given, with maker, checker, reason, hash and id", () => {
    const [head, ...rows] = approvalsCsvRows([
      req({ id: "ar-2", kind: "merchant_resolution", subjectId: "EX-9", version: 2, status: "rejected", amount: null,
        decisions: [{ decision: "reject", by: "Appr One (fictional)", reason: "Wait for the bank line.", at: "2026-12-22T01:00:00.000Z" }] }),
      req({}),
    ]);
    expect(head).toEqual([...APPROVALS_CSV_HEADER]);
    expect(rows.map((r) => r.at(-1))).toEqual(["ar-2", "ar-1"]);
    expect(rows[0].slice(2, 12)).toEqual(["Resolution EX-9 v2", "merchant_resolution", "EX-9", "2", "rejected", "Fin One (fictional)", "Rejected", "Appr One (fictional)", "2026-12-22T01:00:00.000Z", "Wait for the bank line."]);
    expect(rows[1][2]).toBe("Write-off SGD 12.00 v1");
    expect(rows[1][8]).toBe("Approved");
    expect(rows[1][14]).toBe("a".repeat(64));
  });
  it("a superseded request says no decision, with empty checker cells", () => {
    const [, r] = approvalsCsvRows([req({ status: "superseded", decisions: [], closedAt: null })]);
    expect(r.slice(8, 12)).toEqual(["No decision (a newer version replaced it)", "", "", ""]);
    expect(r[1]).toBe("");
  });
  it("says what the approval statement is, as the screen does", () => {
    expect(statementLabel(null)).toBe("");
    expect(statementLabel({ signed: false, valid: null, keyId: null, secondFactorVerifiedAt: null })).toBe("Recorded, unsigned (no signing key configured)");
    expect(statementLabel({ signed: true, valid: "valid", keyId: "k1", secondFactorVerifiedAt: null })).toBe("Signed, signature valid (key k1)");
    expect(statementLabel({ signed: true, valid: "unknown_key", keyId: "k9", secondFactorVerifiedAt: null })).toBe("Signed, signature unknown key (key k9)");
    expect(approvalRequestLabel({ kind: "ledger_reversal", amount: null, subjectId: "x", payload: { proposalId: "JP-1" }, version: 3 })).toBe("Reverse in Xero: JP-1 v3");
  });
  it("a reason that starts like a formula is made safe by the cell writer the export uses", () => {
    const r = approvalsCsvRows([req({ decisions: [{ decision: "approve", by: "x", reason: "=1+1", at: "2026-12-21T03:00:00.000Z" }] })])[1];
    expect(draftCell(r[11]).startsWith("=")).toBe(false);
  });
});

describe("approvals awaiting a decision CSV (B263)", () => {
  it("lists the waiting requests in the order given, with maker, payment, hash and id, and no decision columns", () => {
    const [head, ...rows] = waitingApprovalsCsvRows([
      { ...req({ id: "ar-3", status: "pending", decisions: [], closedAt: null, version: 2 }), orderId: "INV-7" },
      req({ id: "ar-4", kind: "merchant_rate", subjectId: "USDC/SGD@2026-12-21", status: "pending", decisions: [], closedAt: null, amount: null }),
    ]);
    expect(head).toEqual([...WAITING_APPROVALS_CSV_HEADER]);
    expect(head).not.toContain("decision");
    expect(rows[0]).toEqual(["2026-12-21T02:00:00.000Z", "Write-off SGD 12.00 v2", "merchant_writeoff", "WO-1", "2", "Fin One (fictional)", "INV-7", "a".repeat(64), "ar-3"]);
    expect(rows[1][1]).toBe("Exchange rate USDC/SGD v1");
    expect(rows[1][6]).toBe("");
  });
  it("a preparer's name that starts like a formula is made safe by the cell writer", () => {
    const r = waitingApprovalsCsvRows([req({ requestedByName: "@SUM(A1)", status: "pending" })])[1];
    expect(draftCell(r[5]).startsWith("@")).toBe(false);
  });
});

describe("write-offs not yet submitted CSV (B264)", () => {
  it("one row per write-off in the order given, the amount as the exact decimal the caller gives", () => {
    const rows = writeoffsToSubmitCsvRows([
      { id: "WO-2@x", orderId: "INV-2", amountMinor: "9007199254740993", currency: "SGD" },
      { id: "WO-1@x", orderId: "INV-1", amountMinor: "5", currency: "JPY" },
    ], (minor, currency) => `${minor}/${currency}`);
    expect(rows[0]).toEqual([...WRITEOFFS_TO_SUBMIT_CSV_HEADER]);
    expect(rows.slice(1)).toEqual([["WO-2@x", "INV-2", "9007199254740993/SGD", "SGD", "Proposed by the engine, not submitted"], ["WO-1@x", "INV-1", "5/JPY", "JPY", "Proposed by the engine, not submitted"]]);
  });
});
