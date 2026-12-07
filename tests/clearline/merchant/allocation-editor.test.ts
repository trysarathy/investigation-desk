/** B3: the split editor turns typed decimals into whole base units and minor units as strings, never through a float. */
import { describe, expect, it } from "vitest";
import { fromWhole, toWhole } from "@/components/merchant/allocation-editor";

describe("amounts typed in the split editor", () => {
  it("decimals become whole units exactly, also beyond what a float holds", () => {
    expect(toWhole("1,234.5", 2)).toBe("123450");
    expect(toWhole("0.000001", 6)).toBe("1");
    expect(toWhole("123456789012345678901234.123456", 6)).toBe("123456789012345678901234123456");
    expect(toWhole("7", 0)).toBe("7");
    expect(toWhole("0", 2)).toBe("0");
  });
  it("more decimals than the unit has, or anything not a plain decimal, is refused", () => {
    for (const v of ["1.234", "-1", "1e3", "abc", "", "."]) expect(toWhole(v, 2)).toBeNull();
  });
  it("whole units back to a decimal", () => {
    expect(fromWhole("123450", 2)).toBe("1234.50");
    expect(fromWhole("1", 6)).toBe("0.000001");
    expect(fromWhole("5", 0)).toBe("5");
  });
});
