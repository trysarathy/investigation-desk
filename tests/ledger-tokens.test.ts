/**
 * Clearline Ledger tokens (master prompt Part 3.2): every text pair meets 4.5:1 and every UI boundary 3:1, in both
 * themes, recomputed from the real hex values in src/styles/ledger-tokens.css. docs/design/LEDGER.md records the
 * same ratios, so the documented numbers cannot drift from the file.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { contrast } from "../src/lib/clearline/merchant/theme";
import { LEDGER_PAIRS } from "../src/styles/ledger-pairs";

const css = readFileSync(path.join(__dirname, "../src/styles/ledger-tokens.css"), "utf8");
const block = (tag: string) => {
  const start = css.indexOf(`/* ld-tokens:${tag} */`);
  const end = css.indexOf("/* ld-tokens:", start + 5);
  expect(start, tag).toBeGreaterThanOrEqual(0);
  return Object.fromEntries([...css.slice(start, end).matchAll(/--ld-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2].toLowerCase()]));
};
const THEMES = { light: block("light"), dark: block("dark") } as const;
const doc = readFileSync(path.join(__dirname, "../docs/design/LEDGER.md"), "utf8");

describe("Clearline Ledger tokens", () => {
  it("light and dark define the same colour tokens, and the system-preference block repeats dark exactly", () => {
    expect(Object.keys(THEMES.dark).sort()).toEqual(Object.keys(THEMES.light).sort());
    expect(block("dark-media")).toEqual(THEMES.dark);
    expect(Object.keys(THEMES.light).length).toBeGreaterThanOrEqual(30);
  });
  it("every pair names tokens that exist", () => {
    for (const p of LEDGER_PAIRS) for (const t of [p.fg, p.bg]) expect(THEMES.light[t], t).toBeDefined();
  });
  for (const [theme, v] of Object.entries(THEMES)) {
    it(`${theme}: every text pair is at least 4.5:1 and every UI pair at least 3:1`, () => {
      const failing = LEDGER_PAIRS.map((p) => ({ ...p, r: Number(contrast(v[p.fg], v[p.bg]).toFixed(2)) })).filter((p) => !(contrast(v[p.fg], v[p.bg]) >= p.min));
      expect(failing).toEqual([]);
    });
    it(`${theme}: docs/design/LEDGER.md records every pair with its ratio`, () => {
      for (const p of LEDGER_PAIRS) {
        const line = `| ${theme} | \`--ld-${p.fg}\` ${v[p.fg]} | \`--ld-${p.bg}\` ${v[p.bg]} | ${contrast(v[p.fg], v[p.bg]).toFixed(2)}:1 | ${p.min}:1 |`;
        expect(doc, line).toContain(line);
      }
    });
  }
  it("the brief's teal fails as text on the soft tint and the sunken header, which is why --ld-accent-text exists", () => {
    expect(contrast(THEMES.light.accent, THEMES.light["accent-soft"])).toBeLessThan(4.5);
    expect(contrast(THEMES.light.accent, THEMES.light["surface-sunken"])).toBeLessThan(4.5);
  });
});
