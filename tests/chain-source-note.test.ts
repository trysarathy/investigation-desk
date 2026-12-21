import { describe, expect, it } from "vitest";
import { chainSourceNote } from "@/lib/clearline/merchant/chain-source-note";

describe("where a payment's chain records came from", () => {
  it("never calls fictional data a chain read, whatever is stored", () => {
    for (const read of [true, false, null]) {
      expect(chainSourceNote("sample_company", read)).toBe("Fictional sample data: no real chain was read.");
      for (const mode of ["demo", "sample"]) expect(chainSourceNote(mode, read)).toContain("no live chain connection");
    }
  });
  it("never calls a real company's data a recorded fixture", () => {
    for (const read of [true, false, null]) expect(chainSourceNote("live", read)).not.toMatch(/fixture|sample/i);
    expect(chainSourceNote("live", true)).toMatch(/^Read from the chain\./);
    expect(chainSourceNote("live", false)).toMatch(/has not read this transfer on the chain/);
  });
});
