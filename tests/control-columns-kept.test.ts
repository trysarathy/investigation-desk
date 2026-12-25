import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// v4 brief: "Every table supports ... column visibility". B185–B189: a column a person hides on a Control page stays
// hidden after a reload, kept in this browser per organisation and person (`columnsKey`). This test keeps every table
// written directly in a Control page on that rule, so a new page cannot quietly forget it.
const ROOT = path.resolve(__dirname, "../src/app/control");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    return statSync(p).isDirectory() ? files(p) : name.endsWith(".tsx") ? [p] : [];
  });
}
/** Each `<StaticTable` / `<DataTable` opening tag, up to its first `>` that is not inside `{…}`. */
function tags(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/<(StaticTable|DataTable)\b/g)) {
    let depth = 0, i = m.index! + m[0].length;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0 && src[i - 1] !== "=") break;
    }
    out.push(src.slice(m.index!, i + 1));
  }
  return out;
}

describe("Control pages keep hidden columns", () => {
  const all = files(ROOT).map((f) => ({ f: path.relative(ROOT, f), tags: tags(readFileSync(f, "utf8")) })).filter((x) => x.tags.length);
  it("finds the tables", () => expect(all.flatMap((x) => x.tags).length).toBeGreaterThan(10));
  it("every table in a page has a columnsKey per organisation and person", () => {
    const missing = all.flatMap((x) => x.tags.filter((t) => !/columnsKey=/.test(t)).map((t) => `${x.f}: ${t.slice(0, 80)}`));
    expect(missing).toEqual([]);
  });
  it("no two tables share a key", () => {
    const keys = all.flatMap((x) => x.tags.flatMap((t) => [...t.matchAll(/clearline:([a-z0-9:-]+?):columns/g)].map((m) => m[1])));
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });
});
