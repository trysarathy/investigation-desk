/**
 * Step 12 quality gate (spec §12 "high-contrast checks"): in Windows High Contrast / forced-colours mode the browser
 * drops every author background colour. The clear line's filled marks (MiniRail proven dot and missing diamond, the
 * EvidenceRail proven node) and the CompletenessMeter bar and legend keys are drawn with background colour only, so
 * without a forced-colours block they vanish and a proven step looks the same as an empty space. Each must have a
 * forced-colours rule that draws it with system colours (CanvasText, Canvas, Highlight), never author colours.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const css = (f: string) => readFileSync(path.join(__dirname, "..", "src/components/ui", f), "utf8");

/** The body of the first `@media (forced-colors: active) { ... }` block, braces balanced. */
export function forcedColorsBlock(source: string): string {
  const start = source.search(/@media\s*\(\s*forced-colors\s*:\s*active\s*\)\s*\{/);
  if (start < 0) return "";
  let depth = 0;
  const open = source.indexOf("{", start);
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(open + 1, i);
  }
  return "";
}

/** The declarations the block gives a selector (every rule whose selector list names it). */
function rulesFor(block: string, selector: string): string {
  const out: string[] = [];
  for (const m of block.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sels = m[1].split(",").map((s) => s.trim());
    if (sels.some((s) => s === selector || s.startsWith(`${selector} `) || s.startsWith(`${selector}:`))) out.push(m[2]);
  }
  return out.join(";");
}

const SYSTEM = /\b(CanvasText|Canvas|Highlight|HighlightText|LinkText|ButtonText|ButtonBorder|Mark|GrayText)\b/;
const AUTHOR = /var\(|#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i;

describe("forced-colours (high contrast): filled marks stay visible", () => {
  const rail = forcedColorsBlock(css("rail.module.css"));
  const meter = forcedColorsBlock(css("completeness.module.css"));

  it("both stylesheets have a forced-colours block", () => {
    expect(rail).not.toBe("");
    expect(meter).not.toBe("");
  });

  it.each([".d-proven", ".d-missing", ".n-proven"])("rail %s is drawn with system colours", (sel) => {
    const decl = rulesFor(rail, sel);
    expect(decl, sel).toMatch(SYSTEM);
    expect(decl, sel).not.toMatch(AUTHOR);
  });

  it("the filled rail dots opt out of colour forcing so their system-colour fill is kept", () => {
    expect(rulesFor(rail, ".d-proven")).toMatch(/forced-color-adjust\s*:\s*none/);
    expect(rulesFor(rail, ".d-missing")).toMatch(/forced-color-adjust\s*:\s*none/);
  });

  it.each([".bar", ".key", ".s-system", ".s-person", ".s-open", ".s-missing"])("meter %s is drawn with system colours", (sel) => {
    const decl = rulesFor(meter, sel);
    expect(decl, sel).toMatch(SYSTEM);
    expect(decl, sel).not.toMatch(AUTHOR);
  });

  it("the four meter segments stay distinguishable without colour (no two share a fill)", () => {
    const fill = (sel: string) => (rulesFor(meter, sel).match(/background\s*:\s*([^;]+)/)?.[1] ?? "").trim();
    const fills = [".s-system", ".s-person", ".s-open", ".s-missing"].map(fill);
    expect(fills.every(Boolean)).toBe(true);
    expect(new Set(fills).size).toBe(4);
  });

  it("forcedColorsBlock reads a balanced block and returns empty when there is none", () => {
    expect(forcedColorsBlock("a{b:c}")).toBe("");
    expect(forcedColorsBlock("@media (forced-colors: active) { .x { y: z; } }").trim()).toBe(".x { y: z; }");
  });
});
