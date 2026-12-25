/**
 * B200: a batch that does not tie says which check failed in plain words, never a check's code name
 * ("netEqualsBankLine" was shown to customers on the exception page and in the demo).
 */
import { describe, expect, it } from "vitest";
import { failedBatchChecks } from "@/lib/clearline/merchant/batch-checks";
import { case1 } from "@/lib/clearline/merchant/fixtures/case1";
import { minor } from "@/lib/clearline/merchant/fixtures/common";
import { blockingReason } from "../../../scripts/blind/reasons";
import { reconcile } from "./helpers";

describe("batch not tied: the reason in plain words", () => {
  it("a bank line one cent short names the failed check as a sentence", () => {
    const input = case1();
    const r = reconcile({ ...input, bankLines: input.bankLines.map((l) => ({ ...l, amountMinor: minor("5961.23") })) });
    const m = r.records.find((x) => x.orderId === "BK-24817")!;
    expect(m.explanation.ruleId).toBe("M5.batch.not_tied");
    expect(m.attention?.reason).toMatch(/^Settlement batch \S+ does not tie to the cent\. No bank credit equals the net\.$/);
    expect(m.attention?.reason).not.toMatch(/[a-z][A-Z]/); // no camelCase code names
    expect(blockingReason(m)?.condition).toContain("failed: No bank credit equals the net.");
  });
  it("several failures, an unknown check, and none", () => {
    expect(failedBatchChecks({ linesEqualGross: false, netEqualsBankLine: false, noUnexplained: true })).toBe("The payments in the batch do not add up to its gross. No bank credit equals the net.");
    expect(failedBatchChecks({ somethingNew: false })).toBe("Another of its checks fails.");
    expect(failedBatchChecks({ netEqualsBankLine: true })).toBe("One of its checks fails.");
  });
});
