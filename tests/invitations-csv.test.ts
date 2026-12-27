import { describe, expect, it } from "vitest";
import { INVITATIONS_CSV_HEADER, invitationsCsvRows } from "../src/lib/clearline/merchant/invitations-csv";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

const label = (r: string) => ({ finance: "Finance", approver: "Approver" } as Record<string, string>)[r] ?? r;

describe("Admin > Pending invitations CSV rows (B252)", () => {
  it("the table's order and words, the expiry as an ISO time in UTC", () => {
    const rows = invitationsCsvRows([
      { email: "a@fictional.example", role: "finance", expiresAt: "2026-12-30T08:00:00+08:00", expired: false },
      { email: "b@fictional.example", role: "approver", expiresAt: "2026-12-20T00:00:00Z", expired: true },
    ], label);
    expect(rows[0]).toEqual([...INVITATIONS_CSV_HEADER]);
    expect(rows[1]).toEqual(["a@fictional.example", "Finance", "Pending invitation", "2026-12-30T00:00:00.000Z"]);
    expect(rows[2]).toEqual(["b@fictional.example", "Approver", "Expired", "2026-12-20T00:00:00.000Z"]);
  });
  it("none is the header only; an unknown role keeps its key; a formula-like value is made safe by the caller", () => {
    expect(invitationsCsvRows([], label)).toEqual([[...INVITATIONS_CSV_HEADER]]);
    const [, r] = invitationsCsvRows([{ email: "=cmd()@x.example", role: "auditor", expiresAt: "2026-12-30T00:00:00Z", expired: false }], label);
    expect(r[1]).toBe("auditor");
    expect(r.map(draftCell).join(",")).not.toMatch(/^=cmd/);
  });
});
