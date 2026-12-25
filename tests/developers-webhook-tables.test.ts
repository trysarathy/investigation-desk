import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports sorting, filtering, column visibility, pagination and CSV export". B192: Developers >
// Webhook endpoints and Recent deliveries were plain <table>s; they are StaticTables now, like every other Control list.
const src = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/developers/page.tsx"), "utf8");
const part = (from: string, to: string) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));
const endpoints = part("function Endpoints(", "function Deliveries(");
const deliveries = part("function Deliveries(", "export default");

describe("Developers webhook tables (B192)", () => {
  it("finds both sections", () => {
    expect(endpoints).toContain("Webhook endpoints");
    expect(deliveries).toContain("Recent deliveries");
  });
  it("no plain table left on the page", () => expect(src).not.toMatch(/<table\b/));
  it("endpoints: StaticTable, filter, pages of 50, columns kept per organisation and person", () => {
    expect(endpoints).toContain("<StaticTable");
    expect(endpoints).toMatch(/filterLabel="Filter endpoints"/);
    expect(endpoints).toMatch(/pageSize=\{50\}/);
    expect(endpoints).toContain("columnsKey={`clearline:developers-webhooks:columns:${orgId}:${userId}`}");
    for (const h of ["Endpoint", "Events", "24 h success", "Change"]) expect(endpoints).toContain(`header: "${h}"`);
    expect(endpoints).toContain('testId: "webhook-row"');
    expect(endpoints).toContain("/api/control/merchant/webhooks/remove");
  });
  it("deliveries: StaticTable in the server's newest-first order, Export CSV kept", () => {
    expect(deliveries).toContain("<StaticTable");
    expect(deliveries).toMatch(/filterLabel="Filter deliveries"/);
    expect(deliveries).toMatch(/pageSize=\{50\}/);
    expect(deliveries).not.toContain("initialSort");
    expect(deliveries).toContain("columnsKey={`clearline:developers-deliveries:columns:${orgId}:${userId}`}");
    for (const h of ["Time", "Event", "Endpoint", "Response", "Attempt"]) expect(deliveries).toContain(`header: "${h}"`);
    expect(deliveries).toContain('testId: "webhook-try"');
    expect(deliveries).toContain('data-testid="export-webhook-deliveries-csv"');
  });
});
