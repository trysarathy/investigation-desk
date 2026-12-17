import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const doc = readFileSync(join(__dirname, "..", "docs", "PROGRESS.md"), "utf8");

describe("docs/PROGRESS.md", () => {
  it("lists all 12 build steps in order", () => {
    const steps = [...doc.matchAll(/^\| (\d+)\/12 \|/gm)].map((m) => Number(m[1]));
    expect(steps).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
  it("never marks a founder decision as decided", () => {
    expect(doc).not.toMatch(/F[1-5][^|\n]*\b(decided|approved)\b/i);
  });
});
