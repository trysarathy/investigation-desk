/**
 * Master prompt v3 §8: "deep midnight nav on a cool-white canvas". The shell's sidebar uses the Azure nav tokens in
 * both themes, and the active item is marked by the nav-active colour plus a bar (never colour alone: aria-current
 * and weight change too). Contrast of nav-text and nav-active on nav is checked in tests/azure-tokens.test.ts.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const css = readFileSync(path.join(__dirname, "../src/app/globals.css"), "utf8");
const rule = (selector: string) => {
  const i = css.indexOf(`${selector} {`);
  expect(i, selector).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf("}", i));
};

describe("midnight nav", () => {
  it("the sidebar background and its text roles come from the Azure nav tokens", () => {
    const r = rule(".sidebar");
    expect(r).toContain("background: var(--az-nav);");
    expect(r).toContain("--text-2: var(--az-nav-text);");
    expect(r).toContain("--panel: var(--az-nav);");
  });
  it("the full-height column behind the sticky sidebar is the same midnight", () => {
    expect(rule(".shell")).toContain("var(--az-nav) var(--sidebar)");
  });
  it("the active item has the nav-active colour, a heavier weight and a bar", () => {
    const r = rule('.nav-link[aria-current="page"]');
    expect(r).toContain("color: var(--az-nav-active);");
    expect(r).toContain("font-weight: 600;");
    expect(r).toContain("box-shadow: inset 2px 0 0 var(--az-nav-active);");
  });
});
