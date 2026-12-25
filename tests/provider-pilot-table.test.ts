import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports sorting, filtering, column visibility, pagination and CSV export". B198: Provider
// console > Pilot metrics > Per merchant had an Export CSV link (B156) but was still a plain <table>.
const src = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/provider/pilot/page.tsx"), "utf8");
const css = readFileSync(path.resolve(__dirname, "../src/components/merchant/merchant.module.css"), "utf8");

describe("Provider console > Pilot metrics per merchant table (B198)", () => {
  it("is a StaticTable, not a plain table", () => {
    expect(src).toContain("<StaticTable");
    expect(src).not.toMatch(/<table\b/);
  });
  it("filters, pages and keeps hidden columns per organisation and person", () => {
    expect(src).toMatch(/filterLabel="Filter merchants"/);
    expect(src).toMatch(/pageSize=\{50\}/);
    expect(src).toContain("columnsKey={`clearline:provider-pilot:columns:${ctx.orgId}:${ctx.userId}`}");
  });
  it("keeps the server's (Export CSV's) order until someone sorts", () => expect(src).not.toContain("initialSort"));
  it("sorts the numbers as numbers and puts 'not measured yet' last", () => {
    for (const v of ["payments: x.payments", "auto: x.autoMatchedPct", "per100: x.exceptionsPer100", "median: x.medianMinutesToResolve", "minutes: x.minutesLogged"]) expect(src).toContain(v);
    expect(src).toContain("wrong: x.reviewed === 0 ? null : x.reviewedWrong");
  });
  it("keeps the region, every column, the export and the B156 width", () => {
    expect(src).toContain('aria-label="Pilot metrics per merchant table"');
    expect(src).toContain('"export-provider-pilot-csv"');
    for (const h of ["Merchant", "Payments", "Matched automatically", "Wrong in reviewed sample", "Exceptions per 100", "Batch not tied", "Median time to resolve", "Batches tied", "Minutes logged"]) expect(src).toContain(`header: "${h}"`);
    expect(css).toMatch(/\.widePilot table \{ min-width: 1240px; \}/);
  });
  it("shows aggregates only (no merchant record ids)", () => expect(src).not.toMatch(/bankRef|orderId|BK-/));
});
