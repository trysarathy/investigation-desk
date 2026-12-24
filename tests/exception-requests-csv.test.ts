import { describe, expect, it } from "vitest";
import { EXCEPTION_REQUESTS_CSV_HEADER, exceptionRequestsCsvRows } from "../src/lib/clearline/merchant/exception-requests-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

const SHA = "a".repeat(64);

describe("Exception resolution requests CSV rows (B161)", () => {
  it("one row per decision, one row with empty decision cells while undecided, screen order, UTC times", () => {
    const rows = exceptionRequestsCsvRows("EX-1", [
      { version: 2, status: "pending", requestedByName: "Mina Tan", createdAt: "2026-11-04T18:00:00+08:00", payloadSha256: SHA, decisions: [] },
      { version: 1, status: "rejected", requestedByName: null, createdAt: "2026-11-03T00:00:00Z", payloadSha256: SHA, decisions: [{ decision: "reject", by: "A former member", reason: "No receipt.", at: "2026-11-03T01:00:00Z" }] },
    ]);
    expect(rows[0]).toEqual([...EXCEPTION_REQUESTS_CSV_HEADER]);
    expect(rows.slice(1)).toEqual([
      ["EX-1", "v2", "pending", "Mina Tan", "2026-11-04T10:00:00.000Z", SHA, "", "", "", ""],
      ["EX-1", "v1", "rejected", "", "2026-11-03T00:00:00.000Z", SHA, "Rejected", "A former member", "2026-11-03T01:00:00.000Z", "No receipt."],
    ]);
  });
  it("no requests is the header only", () => {
    expect(exceptionRequestsCsvRows("EX-1", [])).toEqual([[...EXCEPTION_REQUESTS_CSV_HEADER]]);
  });
  it("a reason that starts like a formula is made safe by the caller", () => {
    const [, r] = exceptionRequestsCsvRows("EX-1", [{ version: 1, status: "approved", requestedByName: "=cmd", createdAt: "2026-11-01T00:00:00Z", payloadSha256: SHA, decisions: [{ decision: "approve", by: "B", reason: "+1, \"ok\"", at: "2026-11-01T00:00:00Z" }] }]);
    const line = r.map(draftCell).join(",");
    expect(r[6]).toBe("Approved");
    expect(line).not.toMatch(/,=cmd/);
    expect(line).not.toMatch(/,\+1/);
  });
});
