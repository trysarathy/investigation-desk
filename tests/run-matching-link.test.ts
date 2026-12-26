import { describe, expect, it } from "vitest";
import { runMatchingHref } from "@/lib/clearline/merchant/run-matching-link";

describe("B225 Transactions Run matching", () => {
  it("is left out for anyone who may not run, the demo visitor included", () => {
    expect(runMatchingHref(false, ["KB-SG"])).toBeNull();
  });
  it("is left out when there is no entity to run", () => {
    expect(runMatchingHref(true, [])).toBeNull();
  });
  it("lands on the one entity's card", () => {
    expect(runMatchingHref(true, ["KB-SG"])).toBe("/control/merchant/runs#sch-KB-SG");
    expect(runMatchingHref(true, ["a b"])).toBe("/control/merchant/runs#sch-a%20b");
  });
  it("lands on the list of entities when there are several", () => {
    expect(runMatchingHref(true, ["KB-SG", "KB-HK"])).toBe("/control/merchant/runs#schedule-h");
  });
});
