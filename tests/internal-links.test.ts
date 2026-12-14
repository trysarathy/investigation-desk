import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Every literal internal link in src/ must point at a route that exists under src/app.
// It caught `/verify` (the verifier lives at /control/verify) on the month-end and payment pages.
const root = join(__dirname, "..");
const app = join(root, "src", "app");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// Route patterns from src/app: page.tsx, route.ts. Route groups "(x)" vanish; "[x]" matches one segment;
// "[...x]" and "[[...x]]" match the rest.
const routes = walk(app)
  .filter((f) => /[/\\](page\.tsx|route\.ts)$/.test(f))
  .map((f) => relative(app, f).split(sep).slice(0, -1).filter((s) => !/^\(.*\)$/.test(s)));

function exists(path: string, prefix = false): boolean {
  const segs = path.split("/").filter(Boolean);
  return routes.some((r) => {
    if (prefix && r.length <= segs.length) return false;
    for (let i = 0; i < r.length; i++) {
      if (/^\[\[?\.\.\./.test(r[i])) return true;
      if (i >= segs.length) return prefix;
      if (/^\[.+\]$/.test(r[i])) continue;
      if (r[i] !== segs[i]) return false;
    }
    return prefix || r.length === segs.length;
  });
}

// Files served from public/ (for example /samples/<file>.csv).
const isPublic = (href: string) => {
  const first = href.split("/").filter(Boolean)[0];
  try { return !!first && statSync(join(root, "public", first)).isDirectory() || statSync(join(root, "public", href)).isFile(); } catch { return false; }
};

const sources = walk(join(root, "src")).filter((f) => /\.(tsx|ts)$/.test(f));
const links: { file: string; href: string }[] = [];
for (const file of sources) {
  const text = readFileSync(file, "utf8");
  // href="/x", href={"/x"}, href={`/x...`} (template literals are cut at the first ${ ).
  for (const m of text.matchAll(/href=(?:"|\{"|\{`)(\/[^"`?#${}\s]*)/g)) {
    links.push({ file: relative(root, file), href: m[1] });
  }
}

describe("internal links", () => {
  it("finds the links it checks", () => {
    expect(links.length).toBeGreaterThan(50);
  });

  it("every literal internal href has a route", () => {
    // A template link cut at `${id}` ends in "/": some route must continue past that prefix.
    const broken = links.filter((l) => l.href !== "/" && !isPublic(l.href) && !exists(l.href, l.href.endsWith("/")));
    expect(broken.map((l) => `${l.file}: ${l.href}`)).toEqual([]);
  });

  it("the pack verifier is linked at its real path", () => {
    expect(exists("/control/verify")).toBe(true);
    expect(exists("/verify")).toBe(false);
  });
});
