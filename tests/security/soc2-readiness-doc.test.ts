/**
 * Platform plan E5: docs/SOC2_READINESS.md stays honest and checkable. It must say it is not a SOC 2 report, cover every
 * Common Criteria series plus Availability and Confidentiality, give a next step for every row that is not Built, mark
 * paid items, make no compliance claim, and every repository path it cites must exist.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const doc = readFileSync("docs/SOC2_READINESS.md", "utf8");
const rows = doc.split("\n").filter((l) => /^\| (CC|A1|C1)\d?/.test(l));

describe("docs/SOC2_READINESS.md", () => {
  it("says plainly it is not a SOC 2 report and claims no compliance", () => {
    expect(doc).toContain("This is not a SOC 2 report");
    expect(doc).toContain("Clearline has no SOC 2 report");
    expect(doc).not.toMatch(/\b(is|are|being|fully) (SOC ?2 )?(compliant|certified)\b/i);
    expect(doc).not.toMatch(/SOC ?2 (compliant|certified)/i);
  });

  it("covers CC1 to CC9, Availability and Confidentiality", () => {
    for (const c of ["CC1", "CC2", "CC3", "CC4", "CC5", "CC6", "CC7", "CC8", "CC9", "A1.1", "A1.2", "A1.3", "C1.1", "C1.2"]) {
      expect(rows.some((r) => r.startsWith(`| ${c}`)), c).toBe(true);
    }
  });

  it("every row has a status, and every row that is not Built names a next step", () => {
    for (const r of rows) {
      const cells = r.split("|").map((c) => c.trim()).filter(Boolean);
      expect(cells, r).toHaveLength(4);
      expect(["Built", "Partly", "Gap", "Host"], r).toContain(cells[2]);
      expect(cells[3].length, r).toBeGreaterThan(20);
    }
    expect(rows.filter((r) => r.includes("| Gap |")).length).toBeGreaterThan(0); // the gaps are shown, not hidden
  });

  it("marks what costs money and says nothing was bought", () => {
    expect(doc).toContain("needs the founder's approval first; none has been bought");
    for (const paid of ["penetration test", "The auditor", "compliance platform"]) {
      expect(doc.split("\n").some((l) => l.includes(paid) && l.includes("**£**")), paid).toBe(true);
    }
  });

  it("every repository path it cites exists", () => {
    const paths = [...doc.matchAll(/`((?:src|docs|tests|scripts|drizzle|\.github)\/[^`\s]*)`/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(20);
    expect(paths.filter((p) => !existsSync(p))).toEqual([]);
  });
});
