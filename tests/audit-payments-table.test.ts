import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports sorting, filtering, column visibility, pagination and CSV export". B193: Audit >
// Payments in the period was the last Control list with an Export CSV link written as a plain <table>.
const src = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/audit/page.tsx"), "utf8");
const section = src.slice(src.indexOf('aria-labelledby="pays"'), src.indexOf("</section>", src.indexOf('aria-labelledby="pays"')));

describe("Audit > Payments in the period table (B193)", () => {
  it("finds the section", () => expect(section).toContain("Payments in the period"));
  it("is a StaticTable, not a plain table", () => {
    expect(section).toContain("<StaticTable");
    expect(section).not.toMatch(/<table\b/);
  });
  it("filters, pages and keeps hidden columns per organisation and person", () => {
    expect(section).toMatch(/filterLabel="Filter payments"/);
    expect(section).toMatch(/pageSize=\{50\}/);
    expect(section).toContain("columnsKey={`clearline:audit-payments:columns:${ctx.orgId}:${ctx.userId}`}");
  });
  it("keeps the grant's order (the CSV's order) until the Auditor sorts", () => expect(section).not.toContain("initialSort"));
  it("keeps the region the e2e and screen readers use, the columns, the evidence links and the export", () => {
    expect(section).toContain('aria-label="Payments in the period"');
    for (const h of ["Payment", "Entity", "Decision", "Bank evidence", "Evidence pack"]) expect(section).toContain(`header: "${h}"`);
    expect(section).toContain('"pdf"');
    expect(section).toContain('"json"');
    expect(section).toContain('data-testid="export-audit-payments-csv"');
  });
});
