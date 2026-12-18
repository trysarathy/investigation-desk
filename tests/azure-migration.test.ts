/**
 * Step 5 (master prompt v3 §8): the Azure tokens are loaded app-wide, and the older --cl-* tokens that every existing
 * screen uses carry the Azure values for the core roles, in light, dark and the system-preference dark block.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (p: string) => readFileSync(path.join(__dirname, "..", p), "utf8");
const globals = read("src/app/globals.css");
const azure = read("src/styles/azure-tokens.css");

function block(css: string, prefix: string, tag: string): Record<string, string> {
  const start = css.indexOf(`/* ${prefix}-tokens:${tag}`);
  expect(start, `${prefix}:${tag}`).toBeGreaterThanOrEqual(0);
  const next = css.indexOf(`/* ${prefix}-tokens:`, start + 5);
  const seg = css.slice(start, next < 0 ? undefined : next);
  return Object.fromEntries([...seg.matchAll(new RegExp(`--${prefix}-([a-z0-9-]+):\\s*(#[0-9a-fA-F]{6})\\s*;`, "g"))].map((m) => [m[1], m[2].toLowerCase()]));
}

/** --cl-* role → the Azure token it must equal (§8 light/dark tokens). */
const CORE: Record<string, string> = {
  bg: "bg", surface: "surface", sunk: "surface-subtle", tint: "azure-soft", text: "text", muted: "text-2",
  border: "border", "border-strong": "border-control", focus: "focus", accent: "azure-text", "on-accent": "on-azure",
  "brand-accent": "nav-active", brand: "nav", "on-brand-muted": "nav-text",
};

describe("Azure tokens loaded app-wide", () => {
  it("the root layout imports azure-tokens.css before globals.css", () => {
    const layout = read("src/app/layout.tsx");
    const az = layout.indexOf('import "../styles/azure-tokens.css";');
    expect(az).toBeGreaterThanOrEqual(0);
    expect(az).toBeLessThan(layout.indexOf('import "./globals.css";'));
  });
  for (const [cl, az] of [["light", "light"], ["dark", "dark"], ["dark-media", "dark-media"]] as const) {
    it(`${cl}: the core --cl-* roles carry the Azure values`, () => {
      const c = block(globals, "cl", cl);
      const a = block(azure, "az", az);
      const mismatched = Object.entries(CORE).filter(([k, v]) => c[k] !== a[v]).map(([k, v]) => `--cl-${k} ${c[k]} ≠ --az-${v} ${a[v]}`);
      expect(mismatched).toEqual([]);
    });
  }
});
