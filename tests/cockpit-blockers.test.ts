import { describe, expect, it } from "vitest";
import { blockersToClose, type BlockersInput } from "@/lib/clearline/merchant/cockpit-header";

const base: BlockersInput = {
  month: "2026-11", entityId: "SG-01", groups: [], oldestOpenedAt: {}, awaitingReview: 0, missingData: 0,
  missingHref: "/control/merchant/payments?orders=A", periodStatus: "open", refMs: Date.parse("2026-12-14T00:00:00Z"),
  roleLabel: (r) => ({ payment_ops: "Payment Operations", finance: "Finance", admin: "Admin" } as Record<string, string>)[r] ?? r,
};

describe("blockersToClose", () => {
  it("lists only the sign-off when nothing is open", () => {
    const b = blockersToClose(base);
    expect(b.map((x) => x.key)).toEqual(["signoff"]);
    expect(b[0]).toMatchObject({ done: false, owners: ["Admin"], title: "Sign-off of November 2026" });
  });
  it("one line per exception type with owner and the oldest age in whole days", () => {
    const b = blockersToClose({ ...base,
      groups: [{ type: "underpaid", label: "Underpaid", count: 9, valueUnknown: 0, owners: ["payment_ops"] }, { type: "unidentified", label: "Unidentified", count: 1, valueUnknown: 1, owners: ["finance"] }],
      oldestOpenedAt: { underpaid: "2026-12-12T01:00:00Z" } });
    expect(b[0]).toMatchObject({ title: "Underpaid: 9 open", owners: ["Payment Operations"], ageDays: 1, href: "/control/merchant/exceptions?entity=SG-01&type=underpaid" });
    expect(b[1]).toMatchObject({ title: "Unidentified: 1 open", detail: "1 without a known value", ageDays: null });
  });
  it("adds review and missing-data lines only when there are any, and links them", () => {
    const b = blockersToClose({ ...base, awaitingReview: 1, missingData: 3 });
    expect(b.map((x) => x.key)).toEqual(["review", "missing", "signoff"]);
    expect(b[0].title).toBe("1 suggested match waiting for a person");
    expect(b[1]).toMatchObject({ title: "3 payments missing data", href: "/control/merchant/payments?orders=A" });
  });
  it("a locked month is done; an age is never negative", () => {
    const b = blockersToClose({ ...base, periodStatus: "locked", groups: [{ type: "x", label: "X", count: 1, valueUnknown: 0, owners: [] }], oldestOpenedAt: { x: "2026-12-20T00:00:00Z" } });
    expect(b[0].ageDays).toBe(0);
    expect(b.at(-1)).toMatchObject({ done: true, title: "November 2026 signed off and locked" });
  });
});
