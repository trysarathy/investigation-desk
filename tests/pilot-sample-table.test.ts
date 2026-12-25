import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports sorting, filtering, column visibility, pagination and CSV export". B194: Pilot
// metrics > Reviewed sample had an Export CSV link (B154) but was still a plain <table>.
const src = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/pilot/page.tsx"), "utf8");
const section = src.slice(src.indexOf('aria-labelledby="sample"'), src.indexOf("</section>", src.indexOf('aria-labelledby="sample"')));

describe("Pilot metrics > Reviewed sample table (B194)", () => {
  it("finds the section", () => expect(section).toContain("Reviewed sample"));
  it("is a StaticTable, not a plain table", () => {
    expect(section).toContain("<StaticTable");
    expect(section).not.toMatch(/<table\b/);
  });
  it("filters, pages and keeps hidden columns per organisation and person", () => {
    expect(section).toMatch(/filterLabel="Filter the sample"/);
    expect(section).toMatch(/pageSize=\{50\}/);
    expect(section).toContain("columnsKey={`clearline:pilot-sample:columns:${ctx.orgId}:${ctx.userId}`}");
  });
  it("keeps the sample's order (the CSV's order) until someone sorts", () => expect(section).not.toContain("initialSort"));
  it("sorts the explanation by the same words as the Export CSV", () => expect(section).toContain("DECISION_WORDS[x.decision]"));
  it("keeps the region the e2e uses, the columns, the review buttons only for reviewers, and the export", () => {
    expect(section).toContain('aria-label="Reviewed sample table"');
    for (const h of ["Payment", "Explanation", "Reviews", "Your review"]) expect(section).toContain(`header: "${h}"`);
    expect(section).toMatch(/mayReview \? \[\{ id: "mine"/);
    expect(section).toMatch(/mayReview \? \{ mine: <ReviewButtons/);
    expect(section).toContain('data-testid="export-pilot-sample-csv"');
  });
});
