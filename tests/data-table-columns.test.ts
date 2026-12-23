import { describe, expect, it } from "vitest";
import { readHiddenColumns } from "@/components/ui/logic";

/* v4 M3b ("Columns", mockup 02-transactions): the hidden columns kept in this browser (B137). */
describe("kept hidden columns", () => {
  const ids = ["chain", "token", "hash", "from"];
  it("keeps only columns that can be hidden today", () => {
    expect([...readHiddenColumns('["token","gone","from",3]', ids, 6)!]).toEqual(["token", "from"]);
  });
  it("an empty list shows every column again", () => {
    expect(readHiddenColumns("[]", ids, 6)!.size).toBe(0);
  });
  it("nothing stored, a broken value or one that would hide every column gives the defaults", () => {
    expect([readHiddenColumns(null, ids, 6), readHiddenColumns("{", ids, 6), readHiddenColumns('{"a":1}', ids, 6), readHiddenColumns('["chain","token","hash","from"]', ids, 4)]).toEqual([null, null, null, null]);
  });
});
