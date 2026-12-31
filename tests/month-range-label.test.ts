import { describe, expect, it } from "vitest";
import { monthRangeLabel } from "@/components/merchant/EntityMonth";

// B351: the Overview's month pill reads as mockup 01's "1 Nov – 30 Nov 2026"
describe("monthRangeLabel", () => {
  it("writes a month as its first and last day", () => {
    expect(monthRangeLabel("2026-11")).toBe("1 Nov – 30 Nov 2026");
    expect(monthRangeLabel("2026-12")).toBe("1 Dec – 31 Dec 2026");
    expect(monthRangeLabel("2027-01")).toBe("1 Jan – 31 Jan 2027");
  });
  it("counts February in leap and common years", () => {
    expect(monthRangeLabel("2028-02")).toBe("1 Feb – 29 Feb 2028");
    expect(monthRangeLabel("2026-02")).toBe("1 Feb – 28 Feb 2026");
    expect(monthRangeLabel("2100-02")).toBe("1 Feb – 28 Feb 2100");
  });
  it("leaves anything else as it is", () => {
    expect(monthRangeLabel("2026-13")).toBe("2026-13");
    expect(monthRangeLabel("2026-00")).toBe("2026-00");
    expect(monthRangeLabel("Nov 2026")).toBe("Nov 2026");
  });
});
