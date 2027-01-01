import { describe, expect, it } from "vitest";
import { rowCount } from "../src/components/ui/DataTable";

describe("table row count", () => {
  it("says 1 row, not 1 rows", () => {
    expect([rowCount(0), rowCount(1), rowCount(2), rowCount(1200)]).toEqual(["0 rows", "1 row", "2 rows", "1,200 rows"]);
  });
  it("names what a row is when the table says so (B367: the Journal counts lines)", () => {
    const line = ["line", "lines"] as const;
    expect([rowCount(1, line), rowCount(859, line), rowCount(1200, line)]).toEqual(["1 line", "859 lines", "1,200 lines"]);
  });
});
