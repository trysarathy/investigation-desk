import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports sorting, filtering, column visibility, pagination and CSV export". B282: Settlement
// batches and Uploads grow without limit (the server returns every row) and were the lists left without pages.
const read = (f: string) => readFileSync(path.resolve(__dirname, "..", f), "utf8");

describe("lists that grow without limit come in pages of 50 (B282)", () => {
  it("Settlement batches", () => {
    const src = read("src/components/merchant/report-tables.tsx");
    const table = src.slice(src.indexOf("export function BatchesTable"), src.indexOf("export interface EntityDayRow"));
    expect(table).toContain('label="Settlement batches"');
    expect(table).toMatch(/pageSize=\{50\}/);
  });
  it("Uploads", () => {
    const src = read("src/app/control/merchant/uploads/page.tsx");
    const at = src.indexOf('<StaticTable label="Uploads"');
    expect(at).toBeGreaterThan(0);
    expect(src.slice(at, src.indexOf("\n", at))).toMatch(/pageSize=\{50\}/);
  });
});
