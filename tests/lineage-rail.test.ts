import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// B418 (mockup 03-transaction-detail-dark, design source: the rail under step i is
// `background:{"#0B6BFF" if steps[i+1][3] else "repeating-linear-gradient(#AAB8CF 0 4px,transparent 4px 8px)"}`):
// the rail leading INTO a step that is not done is dashed blue-grey, even when the step above it is done.
const css = readFileSync(path.resolve(__dirname, "../src/components/merchant/merchant.module.css"), "utf8");
const rule = (sel: string) => {
  const i = css.indexOf(`${sel} {`);
  return i < 0 ? "" : css.slice(i, css.indexOf("}", i));
};

describe("Lineage rail into a step that is not done (B418)", () => {
  it("a done step followed by a step that is not done draws a dashed blue-grey rail", () => {
    const r = rule('.lineageStep:has(+ .lineageStep:not([data-state="done"]))::before');
    expect(r).toContain("border-left-style: dashed");
    expect(r).toContain("var(--cl-border-strong)");
  });
  it("the rail between two done steps stays solid blue", () => {
    const r = rule(".lineageStep:not(:last-child)::before");
    expect(r).toContain("border-left: 2px solid var(--cl-accent)");
  });
  it("the dash is a border, never a gradient (palette lint)", () => {
    const lineage = css.slice(css.indexOf(".lineage {"), css.indexOf(".lineageDot {"));
    expect(lineage).not.toMatch(/gradient/);
  });
});
