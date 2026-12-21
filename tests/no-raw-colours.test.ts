/**
 * ledger-grade part 9 (blue scheme): every colour lives in the --cl-* design tokens of src/app/globals.css, so the whole
 * scheme changes in that one file. This fails when a stylesheet or a component under src/ introduces a raw colour
 * (#hex, rgb()/rgba(), hsl()/hsla(), or a named colour as a CSS value) outside the token blocks, except in the files
 * listed in docs/design/TOKENS.md ("Exceptions"), each for a stated reason.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { CLEARLINE_THEME, DARK_INK, contrast, safeTheme } from "../src/lib/clearline/merchant/theme";

const ROOT = path.join(__dirname, "..");
const rel = (p: string) => path.relative(ROOT, p).split(path.sep).join("/");

/** Files that may hold colour literals, each with the reason (mirrored in docs/design/TOKENS.md). */
export const RAW_COLOUR_EXCEPTIONS: Record<string, string> = {
  "src/styles/azure-tokens.css": "Clearline Azure token file (master prompt v2, Part C): every colour is a token, guarded by tests/azure-tokens.test.ts and tests/palette-lint.test.ts",
  "src/app/clearline/tokens.css": "token file of the legacy synthetic /clearline console: a verbatim copy of the website tokens, guarded by its own test",
  "src/lib/clearline/merchant/theme.ts": "contrast arithmetic for provider themes needs numbers; the Clearline values are checked equal to the tokens below",
  "src/server/merchant-seed.ts": "fictional provider white-label theme (data, as a provider would store it)",
  "src/lib/clearline/demo/world.ts": "fictional provider white-label theme and logo SVG (data)",
  "src/app/pay/[publicId]/page.tsx": "the QR code library takes literal colours, and a QR code must stay dark on white in both themes for scanners",
  "src/lib/clearline/merchant/reconstruct/render.ts": "self-contained HTML export, opened offline without the app's stylesheet",
  "src/server/access-review.ts": "PDF (pdf-lib rgb()), no CSS",
  "src/server/merchant-ui.ts": "PDF (pdf-lib rgb()), no CSS",
  "src/lib/clearline/exports/month-end-pack.ts": "PDF (pdf-lib rgb()), no CSS",
  "src/lib/clearline/merchant-cases/pdf.ts": "PDF (pdf-lib rgb()), no CSS",
  "src/lib/payments/pdf.ts": "PDF (pdf-lib rgb()), no CSS",
};

const files: string[] = [];
const walk = (d: string) => {
  for (const f of readdirSync(d)) {
    const p = path.join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(css|tsx?)$/.test(f) && !/\.d\.ts$/.test(f)) files.push(p);
  }
};
walk(path.join(ROOT, "src"));

const NAMED = "white|black|red|green|blue|gr[ae]y|orange|yellow|purple|navy|silver|maroon|teal|olive|lime|aqua|fuchsia|pink|brown|gold|indigo|violet";
const H = "#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})";
/** In a stylesheet: any hex colour. */
const HEX_CSS = new RegExp(`(^|[^\\w&#/-])${H}(?![\\w-])`);
/** In TypeScript: a hex colour as a string value ("#1a1a1a", `color:#fff`, "1px solid #ddd"), not "issue #173". */
const HEX_TS = new RegExp(`["'\`:=]\\s*${H}(?![\\w-])|(?:^|\\s)${H}(?=["'\`;])`);
const FUNC = /\b(?:rgba?|hsla?)\(/;
const CSS_NAMED = new RegExp(`(?:color|background(?:-color)?|border(?:-[a-z]+)*|outline(?:-color)?|fill|stroke|box-shadow|text-decoration(?:-color)?|caret-color|accent-color)\\s*:[^;{}]*(?<![-\\w])(?:${NAMED})(?![-\\w])`, "i");
const JSX_NAMED = new RegExp(`\\b(?:color|background(?:Color)?|border(?:[A-Z][a-z]+)*|outline(?:Color)?|fill|stroke)\\s*:\\s*["'\`](?:${NAMED})["'\`]`);

/** Comments removed (block and line), so issue numbers like "#173" and notes about old colours do not count. */
const stripComments = (src: string, css: boolean) => {
  const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  return css ? noBlock : noBlock.replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
};

/** globals.css: colour literals only inside the cl-tokens blocks (light, dark, dark-media). */
const outsideTokenBlocks = (src: string) => {
  const a = src.indexOf("/* cl-tokens:light */");
  const b = src.indexOf("/* cl-tokens:end */");
  expect(a).toBeGreaterThanOrEqual(0);
  expect(b).toBeGreaterThan(a);
  return src.slice(0, a) + "\n".repeat(src.slice(a, b).split("\n").length - 1) + src.slice(b);
};

const isRaw = (line: string, css: boolean) => (css ? HEX_CSS.test(line) || CSS_NAMED.test(line) : HEX_TS.test(line) || JSX_NAMED.test(line)) || FUNC.test(line);

const offenders = (file: string): string[] => {
  const r = rel(file);
  const css = file.endsWith(".css");
  let src = readFileSync(file, "utf8");
  if (r === "src/app/globals.css") src = outsideTokenBlocks(src);
  const out: string[] = [];
  stripComments(src, css).split("\n").forEach((line, i) => {
    if (isRaw(line, css)) out.push(`${r}:${i + 1}: ${line.trim().slice(0, 120)}`);
  });
  return out;
};

describe("no raw colours outside the design tokens", () => {
  it("scans the whole of src (stylesheets and components)", () => {
    expect(files.filter((f) => f.endsWith(".css")).length).toBeGreaterThanOrEqual(12);
    expect(files.length).toBeGreaterThan(300);
  });

  it("no stylesheet or component file introduces a colour literal outside the allowed list", () => {
    const bad = files.filter((f) => !(rel(f) in RAW_COLOUR_EXCEPTIONS)).flatMap(offenders);
    expect(bad, bad.join("\n")).toEqual([]);
  });

  it("the detector catches every kind of literal (and ignores comments and issue numbers)", () => {
    const probe = (s: string, css = true) => stripComments(s, css).split("\n").some((l) => isRaw(l, css));
    expect(probe(".a { color: #fff; }")).toBe(true);
    expect(probe(".a { background: rgba(0, 0, 0, 0.2); }")).toBe(true);
    expect(probe(".a { border: 1px solid hsl(210 40% 50%); }")).toBe(true);
    expect(probe(".a { color: white; }")).toBe(true);
    expect(probe('<p style={{ color: "#1a1a1a" }} />', false)).toBe(true);
    expect(probe('<p style={{ background: "black" }} />', false)).toBe(true);
    expect(probe(".a { color: var(--cl-text); white-space: nowrap; }")).toBe(false);
    expect(probe("// v1 (#173): a token-priced invoice", false)).toBe(false);
    expect(probe('const s = "Token-priced invoices (v1 #173); open question";', false)).toBe(false);
    expect(probe('<i style={{ border: "1px solid #ddd" }} />', false)).toBe(true);
    expect(probe("const css = `p{color:#1b1f24}`;", false)).toBe(true);
    expect(probe(".a { color: var(--green); background: var(--red-soft); }")).toBe(false);
    expect(probe("/* ink #141414 on paper */ .a { color: var(--ink); }")).toBe(false);
    expect(probe('const href = "/control#main";', false)).toBe(false);
  });

  it("every exception is a real file that still needs it, and TOKENS.md lists each with its reason", () => {
    const doc = readFileSync(path.join(ROOT, "docs/design/TOKENS.md"), "utf8");
    for (const f of Object.keys(RAW_COLOUR_EXCEPTIONS)) {
      expect(files.map(rel), f).toContain(f);
      expect(offenders(path.join(ROOT, f)).length, `${f} no longer needs its exception`).toBeGreaterThan(0);
      expect(doc, f).toContain(`\`${f}\``);
    }
  });
});

describe("Clearline's own header colours and the provider themes", () => {
  const css = readFileSync(path.join(ROOT, "src/app/globals.css"), "utf8");
  const light = css.slice(css.indexOf("/* cl-tokens:light */"), css.indexOf("/* cl-tokens:dark */"));
  const token = (name: string) => new RegExp(`--cl-${name}:\\s*(#[0-9a-fA-F]{6});`).exec(light)?.[1].toUpperCase();

  it("the default theme's numbers are the light navy tokens (one place to change the scheme)", () => {
    expect(CLEARLINE_THEME.primary).toBe(token("brand"));
    expect(CLEARLINE_THEME.onPrimary).toBe(token("on-brand"));
    expect(CLEARLINE_THEME.accent).toBe(token("brand-accent"));
    expect(DARK_INK).toBe(token("text"));
  });

  it("a provider's green, teal, brown or purple falls back to Clearline's blue; its name, mark and other colours stay", () => {
    for (const c of ["#15803D", "#0E7C7B", "#8A5300", "#7C3AED", "#D63384"]) {
      const t = safeTheme({ name: "X Pay", colours: { primary: c, accent: c }, logo: { text: "XP" } });
      expect(t, c).toMatchObject({ name: "X Pay", logoText: "XP", primary: CLEARLINE_THEME.primary, accent: CLEARLINE_THEME.accent, fromProvider: true });
    }
    expect(safeTheme({ name: "X Pay", colours: { primary: "#1F4E79", accent: "#7C3AED" } })).toMatchObject({ primary: "#1F4E79", accent: CLEARLINE_THEME.accent });
  });

  it("the test world's provider themes keep header text at 4.5:1 or more", () => {
    // Read as text: the seeds are server-only modules. Northwind (merchant seed), Provider P (demo world), Kestrel (live e2e seed).
    const seeds = ["src/server/merchant-seed.ts", "src/lib/clearline/demo/world.ts", "tests/e2e-merchant/live-seed.ts"].map((f) => readFileSync(path.join(ROOT, f), "utf8"));
    const themes = seeds.flatMap((src) => [...src.matchAll(/colours: \{ primary: "(#[0-9A-Fa-f]{6})", accent: "(#[0-9A-Fa-f]{6})"/g)].map((m) => ({ name: "seed", colours: { primary: m[1], accent: m[2] } })));
    expect(themes.length).toBeGreaterThanOrEqual(3);
    for (const raw of themes) {
      const t = safeTheme(raw);
      expect(t.fromProvider).toBe(true);
      expect(t.primary).toBe(raw.colours.primary.toUpperCase());
      expect(contrast(t.primary, t.onPrimary)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(CLEARLINE_THEME.primary, CLEARLINE_THEME.onPrimary)).toBeGreaterThanOrEqual(4.5);
  });
});
