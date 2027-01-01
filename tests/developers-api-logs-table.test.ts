import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports sorting, filtering, column visibility, pagination and CSV export". B197: Developers >
// Logs had an Export CSV link (B141) but was still a plain <table>.
const src = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/developers/logs/page.tsx"), "utf8");

describe("Developers > Logs table (B197)", () => {
  it("is a StaticTable, not a plain table", () => {
    expect(src).toContain("<StaticTable");
    expect(src).not.toMatch(/<table\b/);
  });
  it("filters, pages and keeps hidden columns per organisation and person", () => {
    expect(src).toMatch(/filterLabel="Filter requests"/);
    expect(src).toMatch(/pageSize=\{50\}/);
    expect(src).toContain("columnsKey={`clearline:developers-api-logs:columns:${ctx.orgId}:${ctx.userId}`}");
  });
  it("keeps the server's newest-first order until someone sorts", () => expect(src).not.toContain("initialSort"));
  it("sorts the duration as a number and the response by the same words as the screen", () => {
    expect(src).toContain("duration: r.durationMs");
    expect(src).toContain("response: `${r.status} · ${res.label}`");
  });
  it("keeps the region, the empty sentence, every column and the export", () => {
    expect(src).toContain('aria-label="API requests table"');
    for (const id of ["api-logs-empty", "export-api-logs-csv", "api-log-row", "api-logs-note"]) expect(src).toContain(`"${id}"`);
    for (const h of ["Time", "Key", "Request", "Response", "Duration"]) expect(src).toContain(`header: "${h}"`);
  });
  it("never shows the query string or the full key (only the masked key the server gives)", () => {
    expect(src).not.toMatch(/r\.query|r\.secret|r\.fullKey/);
  });
  it("B381: the header counts every kept request, and says when only the newest are listed", () => {
    expect(src).toContain("apiRequestTotals(ctx)");
    expect(src).not.toContain("latest {API_LOG_LIMIT}");
    expect(src).toContain('"api-logs-capped"');
    expect(src).toContain("Showing the newest {rows.length} of {total} requests. Export CSV has all of them.");
  });
});
