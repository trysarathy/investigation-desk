import { describe, expect, it } from "vitest";
import { closePercents, closeProgress, closeSentence, latestMonthWithData, monthName } from "../../../src/components/merchant/close-progress";
import { pickEntityMonth } from "../../../src/components/merchant/EntityMonth";
import type { EntitySummary } from "../../../src/server/merchant-ui";

const ent = (id: string, months: string[]): EntitySummary => ({ id, name: id, currency: "SGD", timezone: "UTC", utcOffsetMinutes: 0, ledger: "xero", days: [], months, dataAsOf: null });

describe("latest month with data", () => {
  it("takes the latest valid YYYY-MM whatever the order, ignoring malformed entries", () => {
    expect(latestMonthWithData(["2026-11", "2027-01", "2026-12"])).toBe("2027-01");
    expect(latestMonthWithData(["2026-09", "2026-13", "nope", "2026-9"])).toBe("2026-09");
    expect(latestMonthWithData([])).toBeNull();
  });
  it("the month-end page opens on it, not on the calendar month; an explicit ?month= still wins", () => {
    const es = [ent("A", []), ent("B", ["2026-10", "2026-11"])];
    expect(pickEntityMonth(es, "B")).toEqual({ entity: es[1], month: "2026-11" });
    // an entity with no data opens on the latest month with data of any entity
    expect(pickEntityMonth(es, "A")?.month).toBe("2026-11");
    expect(pickEntityMonth(es, "B", "2026-10")?.month).toBe("2026-10");
    expect(pickEntityMonth([ent("A", [])])?.month).toBe(new Date().toISOString().slice(0, 7));
  });
});

describe("close progress buckets", () => {
  it("matched and matched_with_difference are matched; suggested_for_review needs review; exception is blocked", () => {
    const p = closeProgress({ matched: 21, matched_with_difference: 6, suggested_for_review: 1, exception: 12 });
    expect(p).toEqual({ matched: 27, withDifference: 6, needsReview: 1, blocked: 12, total: 40 });
    expect(closePercents(p)).toEqual({ matched: 68, needsReview: 2, blocked: 30 });
    expect(closeSentence(p, "December 2026")).toBe("1 payment needs review and 12 are blocked before this month can close.");
  });
  it("an unknown decision is never counted as matched", () => {
    expect(closeProgress({ something_new: 2 }).needsReview).toBe(2);
  });
  it("percentages add up to 100 and the sentence reads plainly", () => {
    const p = closeProgress({ matched: 1, suggested_for_review: 1, exception: 1 });
    const pc = closePercents(p);
    expect(pc.matched + pc.needsReview + pc.blocked).toBe(100);
    expect(closeSentence(closeProgress({}), "May 2026")).toBe("There are no payments in May 2026 yet, so there is nothing to match.");
    expect(closeSentence(closeProgress({ matched: 3 }), "May 2026")).toBe("All 3 payments in May 2026 are matched. Work through the remaining steps, then sign the month off.");
    expect(closeSentence(closeProgress({ matched: 3, exception: 1 }), "May 2026")).toBe("1 payment is blocked before this month can close.");
    expect(monthName("2026-12")).toBe("December 2026");
  });
});
