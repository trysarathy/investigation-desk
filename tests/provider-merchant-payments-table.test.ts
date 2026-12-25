import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports sorting, filtering, column visibility, pagination and CSV export". B196: Provider
// console > a merchant's payments had an Export CSV link (B158) but was still a plain <table>.
const src = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/provider/merchants/[id]/page.tsx"), "utf8");

describe("Provider console > a merchant's payments table (B196)", () => {
  it("is a StaticTable, not a plain table", () => {
    expect(src).toContain("<StaticTable");
    expect(src).not.toMatch(/<table\b/);
  });
  it("filters, pages and keeps hidden columns per organisation and person", () => {
    expect(src).toMatch(/filterLabel="Filter payments"/);
    expect(src).toMatch(/pageSize=\{50\}/);
    expect(src).toContain("columnsKey={`clearline:provider-merchant-payments:columns:${ctx.orgId}:${ctx.userId}`}");
  });
  it("keeps the server's order by order id (the CSV's order) until someone sorts", () => expect(src).not.toContain("initialSort"));
  it("sorts the explanation by the same words as the Export CSV", () => expect(src).toContain("explanation: DECISION_WORDS[p.decision] ?? p.decision"));
  it("says so when there are no payments yet", () => expect(src).toContain("<Empty>This merchant has no payments yet.</Empty>"));
  it("keeps the region, the no-grant message, every column and the export", () => {
    expect(src).toContain('aria-label="Merchant payments table"');
    for (const id of ["no-grant", "export-merchant-payments-csv", "merchant-payment-row"]) expect(src).toContain(`"${id}"`);
    for (const h of ["Order", "Explanation", "Rule", "Bank evidence"]) expect(src).toContain(`header: "${h}"`);
  });
});
