import { describe, expect, it } from "vitest";
import { earliestTime, localTimeText, offsetLabel, timeHeader, timeTitle } from "@/lib/clearline/merchant/tx-time";

describe("v4 M3b Transactions Time column", () => {
  it("takes the earliest transfer time and ignores unreadable ones", () => {
    expect(earliestTime(["2026-12-01T02:14:22Z", "2026-11-30T23:00:00.000Z", "bad"])).toBe("2026-11-30T23:00:00.000Z");
    expect(earliestTime([])).toBeNull();
    expect(earliestTime(["bad"])).toBeNull();
  });
  it("formats in the entity's local time, crossing midnight and month ends", () => {
    expect(localTimeText("2026-12-01T02:14:22Z", 480)).toBe("1 Dec 10:14:22");
    expect(localTimeText("2026-11-30T17:00:05Z", 480)).toBe("1 Dec 01:00:05");
    expect(localTimeText("2026-12-01T02:14:22Z", 0)).toBe("1 Dec 02:14:22");
    expect(localTimeText("2026-12-01T02:14:22Z", -300)).toBe("30 Nov 21:14:22");
  });
  it("names the offset in the title and header", () => {
    expect(offsetLabel(480)).toBe("GMT+8");
    expect(offsetLabel(330)).toBe("GMT+5:30");
    expect(offsetLabel(-180)).toBe("GMT-3");
    expect(offsetLabel(0)).toBe("UTC");
    expect(timeTitle("2026-12-01T02:14:22.000Z", 480)).toBe("2026-12-01 10:14:22 GMT+8 (02:14:22 UTC)");
    expect(timeTitle("2026-12-01T02:14:22.000Z", 0)).toBe("2026-12-01 02:14:22 UTC");
    expect(timeHeader([480, 480, null])).toBe("Time (GMT+8)");
    expect(timeHeader([480, 330])).toBe("Time");
    expect(timeHeader([])).toBe("Time");
  });
});
