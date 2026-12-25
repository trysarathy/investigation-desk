import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports sorting, filtering, column visibility, pagination and CSV export". B191: Ledger >
// Posting log was the last list with an Export CSV link written as a plain <table>; it is a StaticTable now.
const src = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/ledger/page.tsx"), "utf8");
const section = src.slice(src.indexOf('aria-labelledby="log"'), src.indexOf("</section>", src.indexOf('aria-labelledby="log"')));

describe("Ledger > Posting log table (B191)", () => {
  it("finds the section", () => expect(section).toContain("Posting log"));
  it("is a StaticTable, not a plain table", () => {
    expect(section).toContain("<StaticTable");
    expect(section).not.toMatch(/<table\b/);
  });
  it("sorts, filters, pages and keeps hidden columns per organisation and person", () => {
    expect(section).toMatch(/filterLabel="Filter postings"/);
    expect(section).toMatch(/pageSize=\{50\}/);
    expect(section).toContain("columnsKey={`clearline:ledger-postings:columns:${ctx.orgId}:${ctx.userId}`}");
    expect(section).toMatch(/initialSort=\{\{ id: "updated", dir: "desc" \}\}/);
  });
  it("keeps the test id, the columns and the actions of the old table", () => {
    expect(section).toContain('testId="posting-log"');
    for (const h of ["Journal", "Status", "In Xero", "Why not posted", "Tries", "Last change", "Action"]) expect(section).toContain(`header: "${h}"`);
    for (const a of ["PostToXeroButton", "RetryReversalButton", "ReverseInXeroForm", "Reversal waiting for approval"]) expect(section).toContain(a);
  });
});
