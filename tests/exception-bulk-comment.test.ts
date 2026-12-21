import { describe, expect, it } from "vitest";
import { bulkCommentText, sendInOrder } from "@/lib/clearline/merchant/bulk-comment";
import { pageOf } from "@/components/ui/logic";

describe("one comment on several exceptions", () => {
  it("sends one at a time, in order", async () => {
    const seen: string[] = [];
    const r = await sendInOrder(["A", "B"], async (id) => { seen.push(id); return null; });
    expect(seen).toEqual(["A", "B"]);
    expect(bulkCommentText(r)).toBe("Saved: your comment is on 2 exceptions.");
  });
  it("stops at the first refusal and leaves only the unsent ones, so a retry never repeats a comment", async () => {
    const seen: string[] = [];
    const r = await sendInOrder(["A", "B", "C"], async (id) => { seen.push(id); return id === "B" ? "This exception is resolved." : null; });
    expect(seen).toEqual(["A", "B"]);
    expect(r).toMatchObject({ done: ["A"], left: ["B", "C"] });
    expect(bulkCommentText(r)).toBe("Stopped at B: This exception is resolved. 1 of 3 commented. The rest are still selected.");
  });
  it("treats an unreachable server as not saved, and says to check", async () => {
    const r = await sendInOrder(["A"], () => Promise.reject(new Error("offline")));
    expect(r.failed?.message).toContain("Check this one");
  });
});

describe("table pages", () => {
  const rows = Array.from({ length: 128 }, (_, i) => i);
  it("cuts the rows and says which are shown", () => {
    expect(pageOf(rows, 0, 50)).toMatchObject({ page: 0, pages: 3, label: "1–50 of 128" });
    expect(pageOf(rows, 2, 50)).toMatchObject({ rows: rows.slice(100), label: "101–128 of 128" });
  });
  it("keeps every row exactly once across the pages", () => expect([0, 1, 2].flatMap((p) => pageOf(rows, p, 50).rows)).toEqual(rows));
  it("clamps a page that no longer exists, and an empty table has one page", () => {
    expect(pageOf(rows, 9, 50).page).toBe(2);
    expect(pageOf([], 3, 50)).toMatchObject({ rows: [], page: 0, pages: 1, label: "0 of 0" });
  });
});
