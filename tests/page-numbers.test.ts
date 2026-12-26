import { describe, expect, it } from "vitest";
import { pageItems, shownRange } from "@/lib/clearline/merchant/page-numbers";

const show = (c: number, p: number) => pageItems(c, p).map((i) => (i.kind === "gap" ? "…" : i.current ? `[${i.n}]` : String(i.n))).join(" ");

describe("B226 Transactions pager, mockup 02", () => {
  it("shows nothing for one page", () => {
    expect(pageItems(1, 1)).toEqual([]);
    expect(pageItems(1, 0)).toEqual([]);
  });
  it("reads like the mockup on the first page", () => {
    expect(show(1, 86)).toBe("[1] 2 … 86");
    expect(show(2, 86)).toBe("1 [2] 3 … 86");
  });
  it("keeps the first and last page in the middle", () => {
    expect(show(40, 86)).toBe("1 … 39 [40] 41 … 86");
    expect(show(86, 86)).toBe("1 … 85 [86]");
  });
  it("shows a one-page gap as that page, not as …", () => {
    expect(show(4, 6)).toBe("1 2 3 [4] 5 6");
    expect(show(1, 3)).toBe("[1] 2 3");
  });
  it("clamps a page out of range", () => {
    expect(show(99, 5)).toBe("1 … 4 [5]");
    expect(show(0, 5)).toBe("[1] 2 … 5");
  });
  it("says which rows are shown", () => {
    expect(shownRange(1, 100, 1471)).toBe("1–100 of 1471");
    expect(shownRange(15, 100, 1471)).toBe("1401–1471 of 1471");
    expect(shownRange(1, 100, 0)).toBe("0 of 0");
  });
});
