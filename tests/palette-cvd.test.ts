/**
 * Colour-vision-deficiency check of the Azure state colours (master prompt v2, Part C.6). Each state colour is
 * simulated for protanopia, deuteranopia and tritanopia (Machado et al. 2009, full severity), the result is
 * snapshotted, and the pairs that must never be confused by colour are held apart (CIE76 ΔE ≥ 15; the lowest today is matched vs claimed under tritanopia in light, 18.5).
 *
 * Pairs that do come close under simulation are listed in docs/design/AZURE.md. They are always told apart by shape
 * and label as well (claimed "?" + dashed line vs pending hollow ring; needs-review half-circle vs exception alert;
 * the violet banner is never a rail state).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { deltaE, simulate, type Cvd } from "../src/lib/design/palette-lint";

const css = readFileSync(path.join(__dirname, "../src/styles/azure-tokens.css"), "utf8");
const block = (tag: string) => {
  const s = css.indexOf(`/* az-tokens:${tag} */`);
  const e = css.indexOf("/* az-tokens:", s + 5);
  return Object.fromEntries([...css.slice(s, e).matchAll(/--az-([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [m[1], m[2].toLowerCase()]));
};
const STATES = ["matched", "review", "exception", "claimed", "pending", "sample"] as const;
const VIZ = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `viz-${i}`);
const TYPES: Cvd[] = ["protanopia", "deuteranopia", "tritanopia"];
// Must stay apart by colour alone: proof against a break, and proof against "needs review".
const MUST_DIFFER: [string, string][] = [["matched", "exception"], ["matched", "review"], ["matched", "claimed"]];

describe.each(["light", "dark"])("%s theme under simulated colour blindness", (theme) => {
  const v = block(theme);
  it("matches the recorded simulation (states and chart series)", () => {
    const sim = Object.fromEntries(TYPES.map((t) => [t, Object.fromEntries([...STATES, ...VIZ].map((k) => [k, simulate(v[k], t)]))]));
    expect(sim).toMatchSnapshot();
  });
  it.each(TYPES)("%s: proof, breaks and claims stay distinguishable by colour", (t) => {
    for (const [a, b] of MUST_DIFFER) expect(deltaE(simulate(v[a], t), simulate(v[b], t)), `${a} vs ${b}`).toBeGreaterThanOrEqual(15);
  });
});
