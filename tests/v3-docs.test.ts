import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// v3 docs: founder decisions stay raised (not decided), LATER exists, the connector interface is documented
// against real code, and every `src/...` path the new sections cite exists.
const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const decisions = read("docs/DECISIONS.md");
const later = read("docs/LATER.md");
const arch = read("docs/ARCHITECTURE.md");
const archV3 = arch.slice(arch.indexOf("## 4. v3: the connector interface"));
const auditV3 = read("docs/STEP0_AUDIT.md").slice(read("docs/STEP0_AUDIT.md").indexOf("## 8. Update for master prompt v3"));

describe("docs/DECISIONS.md", () => {
  it("lists F1–F5 as open founder decisions, not decided", () => {
    const open = decisions.slice(decisions.indexOf("## Open founder decisions (raised, NOT decided)"), decisions.indexOf("## Build decisions"));
    for (const f of ["F1", "F2", "F3", "F4", "F5"]) expect(open).toContain(`| ${f} |`);
    expect(decisions.slice(decisions.indexOf("## Build decisions"))).not.toMatch(/\| F[1-5] \|/);
  });
  it("records that USDC on Tron stays unsupported", () => {
    expect(decisions).toMatch(/USDC on Tron stays unsupported/);
  });
});

describe("docs/LATER.md", () => {
  it("parks the v3 do-not-build list", () => {
    for (const s of ["Cost basis", "DeFi", "custody", "NetSuite"]) expect(later).toContain(s);
  });
});

describe("ARCHITECTURE.md §4 and STEP0_AUDIT.md §8", () => {
  it("documents SourceAdapter with discover, fetch(period) and normalise, and where it is in code", () => {
    expect(archV3).toMatch(/interface SourceAdapter/);
    for (const m of ["discover()", "fetch(period", "normalise("]) expect(archV3).toContain(m);
    expect(archV3).toMatch(/Status: \*\*in code\*\* in `src\/lib\/clearline\/merchant\/adapters\/source-adapter.ts`/);
    expect(archV3).toContain("```mermaid");
  });
  it("every cited source path exists", () => {
    const paths = [
      ...[...archV3.matchAll(/`((?:merchant|provider-api|ingest|accounting)\/[^`\s*]+?\.ts)`/g)].map((m) => `src/lib/clearline/${m[1]}`),
      ...[...(archV3 + auditV3).matchAll(/`((?:src|tests)\/[^`\s*]+)`/g)].filter((m) => !m[1].includes("...")).map((m) => m[1].replace(/\/$/, "")),
    ];
    expect(paths.length).toBeGreaterThan(8);
    for (const p of paths) expect(existsSync(join(root, p)), p).toBe(true);
  });
});
