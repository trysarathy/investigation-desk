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
const BRIEF_LIGHT: Record<string, string> = {
  bg: "#f7f8fb", surface: "#ffffff", "surface-subtle": "#eef1f6", border: "#dde2eb", "border-control": "#7a869c",
  text: "#0e1525", "text-2": "#5b6578", nav: "#0b1020", "nav-text": "#c7d0e6", "nav-active": "#5aa2ff",
  azure: "#0a6cd6", "azure-hover": "#0858b0", "azure-text": "#0858b0", "azure-soft": "#e8f2fd",
  review: "#f26b0f", "review-tint": "#fff1e6", exception: "#d6264f", "exception-tint": "#fde8ee",
  claimed: "#64748b", sample: "#7c3aed", "approved-bg": "#0858b0",
};
const BRIEF_DARK: Record<string, string> = {
  bg: "#0b1020", surface: "#121935", "surface-raised": "#1a2347", border: "#2a3563", text: "#e8ecf8",
  "text-2": "#9aa6c4", azure: "#5aa2ff", "on-azure": "#0b1020", review: "#ff8a3d", exception: "#ff6b8a",
  claimed: "#94a3b8", sample: "#a78bfa",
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

  it("the brief's azure fails as text on its tint and the subtle surface, which is why --az-azure-text exists", () => {
    expect(contrastRatio(THEMES.light.azure, THEMES.light["azure-soft"])).toBeLessThan(4.5);
    expect(contrastRatio(THEMES.light.azure, THEMES.light["surface-subtle"])).toBeLessThan(4.5);
  });

  it("orange is never text on light, and crimson text is not used on its own tint", () => {
    expect(contrastRatio(THEMES.light.review, THEMES.light.surface)).toBeLessThan(4.5);
    expect(contrastRatio(THEMES.light.exception, THEMES.light["exception-tint"])).toBeLessThan(4.5);
    expect(AZURE_PAIRS.some((p) => p.fg === "review" && p.min === 4.5)).toBe(false);
    expect(AZURE_PAIRS.some((p) => p.fg === "exception" && p.bg === "exception-tint")).toBe(false);
  });
});
