/**
 * Azure palette lint (master prompt v2, Part C.1): no green, teal or brown anywhere in tokens, CSS, SVG, HTML or
 * colour literals in code, across src/, public/ and docs/design/. Rules: src/lib/design/palette-lint.ts.
 *
 * Colours that were already in the code on 14 Dec 2026 are frozen in tests/fixtures/palette-baseline.json so that
 * CI stays green while they are removed. A file may only lose entries: a new forbidden colour, or any forbidden
 * colour in a file not in the baseline, fails. When a file is cleaned, its entry must be deleted from the baseline.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { classify, findForbidden, hexToRgb } from "../src/lib/design/palette-lint";

const root = join(__dirname, "..");
const SKIP = new Set(["node_modules", ".git", ".next", "test-results", "playwright-report", "coverage"]);
const EXT = /\.(css|scss|svg|html|tsx|ts|mjs|cjs|js|json)$/;
const CODE = /\.(tsx|ts|mjs|cjs|js|json|html)$/;
// The lint's own source names example colours in comments only; it is not UI.
const IGNORE = new Set(["src/lib/design/palette-lint.ts"]);

function walk(dir: string): string[] {
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  return names.flatMap((n) => {
    if (SKIP.has(n)) return [];
    const p = join(dir, n);
    const st = statSync(p);
    return st.isDirectory() ? walk(p) : EXT.test(n) && st.size < 2_000_000 ? [p] : [];
  });
}

const CONFIGS = ["tailwind.config.ts", "tailwind.config.js", "tailwind.config.mjs"].map((f) => join(root, f)).filter((f) => { try { return statSync(f).isFile(); } catch { return false; } });
const files = [...walk(join(root, "src")), ...walk(join(root, "public")), ...walk(join(root, "docs", "design")), ...CONFIGS];

const found: Record<string, Record<string, number>> = {};
for (const f of files) {
  const rel = relative(root, f).split(sep).join("/");
  if (IGNORE.has(rel)) continue;
  for (const x of findForbidden(readFileSync(f, "utf8"), { code: CODE.test(f) })) {
    const c = x.colour.toLowerCase();
    (found[rel] ??= {})[c] = (found[rel][c] ?? 0) + 1;
  }
}
const baseline: Record<string, Record<string, number>> = JSON.parse(readFileSync(join(__dirname, "fixtures", "palette-baseline.json"), "utf8"));

describe("palette lint: rules", () => {
  const is = (hex: string) => classify(hexToRgb(hex)!);
  it("flags green, teal and brown", () => {
    for (const c of ["#15803d", "#4ade80", "#0e7c7b", "#7dd3c8", "#2f5d62", "#808000", "#6b4400", "#8a5300", "#a0522d"]) expect(is(c), c).not.toBeNull();
  });
  it("flags purple, violet and magenta (v4 brief: no purple)", () => {
    for (const c of ["#7c3aed", "#8b5cf6", "#a78bfa", "#5b21b6", "#c4b5fd", "#d63384", "#f06bb0", "#4535a6"]) expect(is(c), c).toBe("purple");
  });
  it("allows azure, navy, indigo-blue, sky, periwinkle, bright orange, crimson, slate and greys", () => {
    for (const c of ["#0b6bff", "#0a1f44", "#0d2652", "#3d8bff", "#4338ca", "#0284c7", "#38bdf8", "#5b6ba3", "#8b9bd0", "#f26b0f", "#ff8a3d", "#fff1e6", "#c21d3a", "#ff7b92", "#64748b", "#ffffff", "#0b1a33", "#55657f"]) expect(is(c), c).toBeNull();
  });
  it("reads rgb() and hsl() as well as hex, and ignores PR numbers in code comments", () => {
    expect(findForbidden("color: rgb(21, 128, 61);")).toHaveLength(1);
    expect(findForbidden("color: hsl(150, 60%, 40%);")).toHaveLength(1);
    expect(findForbidden("// fixed in #174 and #165", { code: true })).toHaveLength(0);
    expect(findForbidden('style={{ color: "#15803d" }}', { code: true })).toHaveLength(1);
    expect(findForbidden("`.ok{color:#11612b}`", { code: true })).toHaveLength(1);
  });
});

describe("palette lint: the repository", () => {
  it("scans the files it should", () => {
    expect(files.length).toBeGreaterThan(300);
    expect(files.some((f) => f.endsWith(join("src", "app", "globals.css")))).toBe(true);
  });
  it("has no forbidden colour beyond the frozen baseline", () => {
    const over: string[] = [];
    for (const [file, colours] of Object.entries(found)) {
      for (const [c, n] of Object.entries(colours)) {
        const allowed = baseline[file]?.[c] ?? 0;
        if (n > allowed) over.push(`${file}: ${c} ×${n} (baseline ${allowed})`);
      }
    }
    expect(over).toEqual([]);
  });
  it("the baseline only shrinks: entries that are gone must be deleted from it", () => {
    const stale: string[] = [];
    for (const [file, colours] of Object.entries(baseline)) {
      for (const [c, n] of Object.entries(colours)) if ((found[file]?.[c] ?? 0) < n) stale.push(`${file}: ${c}`);
    }
    expect(stale).toEqual([]);
  });
});
