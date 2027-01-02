/**
 * B409: a stylesheet that reads a custom property nobody defines (`var(--cl-ink)`) is invalid at computed-value time,
 * so the browser silently drops the declaration and the element inherits whatever is around it. That hid the sign-in
 * page's "Open demo" colour (B409) and the code font of the transaction panel (B408) until a screen was compared with
 * its mockup. This fails when any stylesheet under src/ reads `var(--x)` with no fallback and no file under src/
 * defines `--x` (in a stylesheet, or as a style-object key in a component).
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.join(__dirname, "..");
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(css|tsx?)$/.test(n)) out.push(p);
  }
  return out;
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");

/** Names defined anywhere: `--x:` in CSS (or a CSS string), `"--x":` / `["--x"]` in a style object or a type. */
export function definedVars(sources: string[]): Set<string> {
  const d = new Set<string>();
  for (const s of sources) {
    for (const m of s.matchAll(/(--[A-Za-z0-9_-]+)["'`]?\s*:/g)) d.add(m[1]);
    for (const m of s.matchAll(/\[\s*["'`](--[A-Za-z0-9_-]+)["'`]\s*\]/g)) d.add(m[1]);
    for (const m of s.matchAll(/setProperty\(\s*["'`](--[A-Za-z0-9_-]+)/g)) d.add(m[1]);
  }
  return d;
}

/** `var(--x)` reads with no fallback in one stylesheet (comments removed). */
export function bareReads(css: string): string[] {
  return [...stripComments(css).matchAll(/var\(\s*(--[A-Za-z0-9_-]+)\s*\)/g)].map((m) => m[1]);
}

describe("B409: every CSS variable a stylesheet reads is defined", () => {
  it("finds a read of an undefined variable (the check itself works)", () => {
    const d = definedVars([":root { --cl-text: #000; }", 'const v = { "--brand": b };']);
    const reads = bareReads(".a { color: var(--cl-ink); } /* var(--cl-*) */ .b { color: var(--cl-text); } .c { color: var(--x, red); } .d { color: var(--brand); }");
    expect(reads).toEqual(["--cl-ink", "--cl-text", "--brand"]);
    expect(reads.filter((v) => !d.has(v))).toEqual(["--cl-ink"]);
  });

  it("no stylesheet under src/ reads a variable that nothing defines", () => {
    const files = walk(path.join(ROOT, "src"));
    const d = definedVars(files.map((f) => readFileSync(f, "utf8")));
    const missing: string[] = [];
    for (const f of files.filter((x) => x.endsWith(".css"))) {
      for (const v of new Set(bareReads(readFileSync(f, "utf8")))) if (!d.has(v)) missing.push(`${rel(f)}: var(${v})`);
    }
    expect(missing).toEqual([]);
  });
});
