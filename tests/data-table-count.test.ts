import { describe, expect, it } from "vitest";
import { rowCount } from "../src/components/ui/DataTable";

describe("table row count", () => {
  it("says 1 row, not 1 rows", () => {
    expect([rowCount(0), rowCount(1), rowCount(2), rowCount(1200)]).toEqual(["0 rows", "1 row", "2 rows", "1,200 rows"]);
  });
});
