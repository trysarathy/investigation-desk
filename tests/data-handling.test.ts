import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTROLS_BUILT, DATA_HANDLED, READ_ONLY_FACTS, SOC2_STATUS } from "@/lib/clearline/data-handling";

// B247: the words of "How Clearline handles your data" stay honest and in step with docs/SECURITY.md
const doc = readFileSync("docs/SECURITY.md", "utf8");
const all = [...READ_ONLY_FACTS, ...CONTROLS_BUILT, SOC2_STATUS, ...DATA_HANDLED.flatMap((d) => [d.what, d.why, d.where])].join("\n");

describe("data handling page text", () => {
  it("says Clearline is read-only: no keys, no signing, no moving money", () => {
    expect(READ_ONLY_FACTS.join(" ")).toMatch(/never holds private keys/);
    expect(READ_ONLY_FACTS.join(" ")).toMatch(/never signs a transaction and never moves money/);
  });
  it("claims no certification, compliance or audit", () => {
    expect(all).not.toMatch(/\b(certified|compliant|SOC 2 (Type|certified|compliant))\b/i);
    expect(SOC2_STATUS).toMatch(/has not been audited and has no SOC 2 report/);
    expect(doc).toMatch(/SOC 2 report: none\. Clearline has not been audited\./);
  });
  it("names the page in docs/SECURITY.md", () => {
    expect(doc).toContain("/control/merchant/data-security");
  });
  it("lists each kind of data once, with why and where", () => {
    expect(new Set(DATA_HANDLED.map((d) => d.what)).size).toBe(DATA_HANDLED.length);
    for (const d of DATA_HANDLED) { expect(d.why.length).toBeGreaterThan(0); expect(d.where.length).toBeGreaterThan(0); }
  });
});
