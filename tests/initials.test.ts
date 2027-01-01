import { describe, expect, it } from "vitest";
import { initialsOf } from "@/lib/format";

describe("initialsOf (the avatar in the top bar and on the Exceptions queue)", () => {
  it("leaves out what is in brackets, so a demo name never shows a bracket", () => {
    expect(initialsOf("Finance (demo)")).toBe("F");
    expect(initialsOf("Priya Raman (Northwind, demo)")).toBe("PR");
    expect(initialsOf("(demo) Lee Tan")).toBe("LT");
  });
  it("takes the first letter or digit of the first two words", () => {
    expect(initialsOf("Aashmiin Kaur")).toBe("AK");
    expect(initialsOf("ana-maría ortiz lópez")).toBe("AO");
    expect(initialsOf("'Sam' O'Neil")).toBe("SO");
    expect(initialsOf("Émile Zola")).toBe("ÉZ");
  });
  it("says ? when nothing is left", () => {
    expect(initialsOf("")).toBe("?");
    expect(initialsOf("  (demo) ")).toBe("?");
    expect(initialsOf("— —")).toBe("?");
  });
});
