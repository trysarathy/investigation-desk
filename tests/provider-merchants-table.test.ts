import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports sorting, filtering, column visibility, pagination and CSV export". B195: Provider
// console > Merchants had an Export CSV link (B155) but was still a plain <table>.
const src = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/provider/page.tsx"), "utf8");

describe("Provider console > Merchants table (B195)", () => {
  it("is a StaticTable, not a plain table", () => {
    expect(src).toContain("<StaticTable");
    expect(src).not.toMatch(/<table\b/);
  });
  it("filters, pages and keeps hidden columns per organisation and person", () => {
    expect(src).toMatch(/filterLabel="Filter merchants"/);
    expect(src).toMatch(/pageSize=\{50\}/);
    expect(src).toContain("columnsKey={`clearline:provider-merchants:columns:${ctx.orgId}:${ctx.userId}`}");
  });
  it("keeps the server's order by name (the CSV's order) until someone sorts", () => expect(src).not.toContain("initialSort"));
  it("sorts access by the same words as the Export CSV", () => expect(src).toContain("access: ACCESS_WORDS[m.grantScope]"));
  it("keeps the region, row and cell test ids the e2e uses, every column and the export", () => {
    expect(src).toContain('aria-label="Merchants table"');
    for (const id of ["merchant-row", "merchant-per100", "merchant-batch-not-tied", "aggregates-only", "export-provider-merchants-csv"]) expect(src).toContain(`"${id}"`);
    for (const h of ["Merchant", "Payments", "Auto-match rate", "Exceptions per 100 payments", "Batch not tied", "Oldest open exception", "Last ingestion", "Access"]) expect(src).toContain(`header: "${h}"`);
  });
  it("shows a merchant's payments link only under a full grant", () => {
    expect(src).toMatch(/m\.grantScope === "full"\s*\? <><Chip tone="info">Full access granted<\/Chip><br \/><a href=\{`\/control\/merchant\/provider\/merchants\/\$\{m\.merchantOrgId\}`\}>View payments<\/a><\/>/);
  });
});
