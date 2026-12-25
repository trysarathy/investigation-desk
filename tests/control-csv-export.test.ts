import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports ... CSV export". B190: every Control page file that draws a table also offers at least
// as many "Export CSV" links as it has tables, so a new page cannot quietly forget the export. Fails on `v1/integrated`
// before B190 (Trade cases had none).
const ROOT = path.resolve(__dirname, "../src/app/control");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? files(p) : name.endsWith(".tsx") ? [p] : [];
  });
}

describe("Control tables export CSV", () => {
  const pages = files(ROOT).map((f) => {
    const src = readFileSync(f, "utf8");
    return { f: path.relative(ROOT, f), tables: [...src.matchAll(/<(StaticTable|DataTable)\b/g)].length, exports: [...src.matchAll(/>Export CSV<\/(a|button)>/g)].length };
  }).filter((p) => p.tables > 0);
  it("finds the tables", () => expect(pages.length).toBeGreaterThan(10));
  it("each page has an Export CSV link per table", () => {
    expect(pages.filter((p) => p.exports < p.tables).map((p) => `${p.f}: ${p.tables} table(s), ${p.exports} export(s)`)).toEqual([]);
  });
});
