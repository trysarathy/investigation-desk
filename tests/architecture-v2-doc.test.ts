import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// docs/architecture/CLEARLINE_V2.md: every code path it cites must exist (line numbers inside the file),
// it must carry a diagram with a text version, and the controls that are not built must stay marked so.
const root = join(__dirname, "..");
const doc = readFileSync(join(root, "docs", "architecture", "CLEARLINE_V2.md"), "utf8");
const cited = [...doc.matchAll(/`((?:src|drizzle|scripts|ops|docs)\/[^`\s:]+?)(?::(\d+))?`/g)]
  .map((m) => ({ path: m[1], line: m[2] ? Number(m[2]) : undefined }));

describe("architecture v2 doc", () => {
  it("cites real files", () => {
    expect(cited.length).toBeGreaterThan(15);
    for (const c of cited) {
      expect(existsSync(join(root, c.path)), c.path).toBe(true);
      if (c.line !== undefined) {
        expect(c.line).toBeLessThanOrEqual(readFileSync(join(root, c.path), "utf8").split("\n").length);
      }
    }
  });

  it("has a mermaid diagram and a text version", () => {
    expect(doc).toMatch(/```mermaid\nflowchart/);
    expect(doc).toMatch(/Text version/);
  });

  it("does not present unbuilt controls as built", () => {
    const row = (name: RegExp) => doc.split("\n").find((l) => name.test(l)) ?? "";
    expect(row(/^\| A hosted KMS/)).toContain("NOT BUILT");
    expect(row(/^\| SAML/)).toContain("NOT BUILT");
    expect(row(/^\| Bank account numbers encrypted/)).toContain("NOT BUILT");
    expect(doc).not.toMatch(/probabilistic confidence|USDC on TRON|Triple-A/i);
  });
});
