/**
 * Clearline Azure tokens (master prompt v2, Part C.6): every text pair meets 4.5:1 and every UI pair 3:1, in both
 * themes, recomputed from the real hex values in src/styles/azure-tokens.css. docs/design/AZURE.md records the same
 * ratios, so the documented numbers cannot drift from the file.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { contrastRatio, findForbidden } from "../src/lib/design/palette-lint";
import { AZURE_PAIRS } from "../src/styles/azure-pairs";

const css = readFileSync(path.join(__dirname, "../src/styles/azure-tokens.css"), "utf8");
const block = (tag: string) => {
  const start = css.indexOf(`/* az-tokens:${tag} */`);
  const end = css.indexOf("/* az-tokens:", start + 5);
  expect(start, tag).toBeGreaterThanOrEqual(0);
  return Object.fromEntries([...css.slice(start, end).matchAll(/--az-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2].toLowerCase()]));
};
const THEMES = { light: block("light"), dark: block("dark") } as const;
const doc = readFileSync(path.join(__dirname, "../docs/design/AZURE.md"), "utf8");

// The brief's own values (Part C.2–C.4), so a later edit cannot drift from them silently.
// v4 approved mockups (founder, 21 Dec 2026; tokens from clearline-design-source.py.txt). Deviations, each for a
// contrast or palette rule, are listed in docs/design/AZURE.md: light azure #0a66f5 (the mockup's #0B6BFF is 4.29:1 as
// a link on the page), light review stays #f26b0f (the mockup's #B25E00 is in the palette lint's brown zone), dark
// azure #3d8bff with navy ink (the mockup's #0B6BFF is 3.86:1 as a link on the dark page).
const BRIEF_LIGHT: Record<string, string> = {
  bg: "#f4f7fc", surface: "#ffffff", "surface-subtle": "#e9eef6", border: "#dce3ef", "border-control": "#7a869c",
  text: "#0b1a33", "text-2": "#55657f", nav: "#0a1f44", "nav-text": "#afc0e0", "nav-active": "#3d8bff",
  azure: "#0a66f5", "azure-hover": "#0756d1", "azure-text": "#0756d1", "azure-soft": "#eef5ff",
  review: "#f26b0f", "review-tint": "#fff4dc", exception: "#c21d3a", "exception-tint": "#fde8ec",
  claimed: "#55657f", sample: "#0756d1", "approved-bg": "#0756d1",
};
const BRIEF_DARK: Record<string, string> = {
  bg: "#081734", surface: "#0d2148", "surface-raised": "#12305f", border: "#1e3a6b", text: "#e6edfa",
  "text-2": "#9db0d3", azure: "#3d8bff", "on-azure": "#081734", review: "#f2b45a", exception: "#ff7b92",
  claimed: "#9db0d3", sample: "#9cc3ff",
};

describe("Clearline Azure tokens", () => {
  it("light and dark define the same colour tokens, and the system-preference block repeats dark exactly", () => {
    expect(Object.keys(THEMES.dark).sort()).toEqual(Object.keys(THEMES.light).sort());
    expect(block("dark-media")).toEqual(THEMES.dark);
    expect(Object.keys(THEMES.light).length).toBeGreaterThanOrEqual(35);
  });

  it("keeps the brief's values (deviations are listed in docs/design/AZURE.md)", () => {
    expect(Object.fromEntries(Object.keys(BRIEF_LIGHT).map((k) => [k, THEMES.light[k]]))).toEqual(BRIEF_LIGHT);
    expect(Object.fromEntries(Object.keys(BRIEF_DARK).map((k) => [k, THEMES.dark[k]]))).toEqual(BRIEF_DARK);
  });

  it("no token is green, teal or brown", () => {
    expect(findForbidden(css)).toEqual([]);
  });

  it("every pair names tokens that exist", () => {
    for (const p of AZURE_PAIRS) for (const t of [p.fg, p.bg]) expect(THEMES.light[t], t).toBeDefined();
  });

  for (const [theme, v] of Object.entries(THEMES)) {
    it(`${theme}: every text pair is at least 4.5:1 and every UI pair at least 3:1`, () => {
      const failing = AZURE_PAIRS.map((p) => ({ ...p, r: Number(contrastRatio(v[p.fg], v[p.bg]).toFixed(2)) })).filter((p) => !(contrastRatio(v[p.fg], v[p.bg]) >= p.min));
      expect(failing).toEqual([]);
    });
    it(`${theme}: docs/design/AZURE.md records every pair with its ratio`, () => {
      for (const p of AZURE_PAIRS) {
        const line = `| ${theme} | \`--az-${p.fg}\` ${v[p.fg]} | \`--az-${p.bg}\` ${v[p.bg]} | ${contrastRatio(v[p.fg], v[p.bg]).toFixed(2)}:1 | ${p.min}:1 |`;
        expect(doc, line).toContain(line);
      }
    });
  }

  it("--az-azure-text (not the brighter azure) is the text colour on the tint and the subtle surface", () => {
    expect(contrastRatio(THEMES.light["azure-text"], THEMES.light["azure-soft"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(THEMES.light["azure-text"], THEMES.light["surface-subtle"])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(THEMES.light.azure, THEMES.light["surface-subtle"])).toBeLessThan(4.5);
  });

  it("orange is never text on light, and crimson text is not paired with its own tint", () => {
    expect(contrastRatio(THEMES.light.review, THEMES.light.surface)).toBeLessThan(4.5);
    expect(AZURE_PAIRS.some((p) => p.fg === "review" && p.min === 4.5)).toBe(false);
    expect(AZURE_PAIRS.some((p) => p.fg === "exception" && p.bg === "exception-tint")).toBe(false);
  });
});
