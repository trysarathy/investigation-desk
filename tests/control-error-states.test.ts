import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ControlError from "@/app/control/error";

// v4 brief: "Every screen has empty, loading (skeleton) and error states." B113: every Control page has a loading and an
// error state of its own or from a parent folder, up to src/app/control.
const ROOT = path.resolve(__dirname, "../src/app/control");

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return pages(p);
    return name === "page.tsx" ? [dir] : [];
  });
}
function nearest(dir: string, file: string): string | null {
  for (let d = dir; d.startsWith(ROOT); d = path.dirname(d)) if (existsSync(path.join(d, file))) return d;
  return null;
}

describe("Control pages: loading and error states", () => {
  const all = pages(ROOT);
  it("finds the pages", () => expect(all.length).toBeGreaterThan(40));
  it.each(["loading.tsx", "error.tsx"])("every page has a %s", (file) => {
    expect(all.filter((d) => nearest(d, file) === null).map((d) => path.relative(ROOT, d))).toEqual([]);
  });

  it("the shared error state is plain English, offers a retry and a way back, and shows no error details", () => {
    const html = renderToStaticMarkup(createElement(ControlError, { error: new Error("secret stack detail db=xyz"), reset: () => {} }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("This page could not load");
    expect(html).toContain("Nothing was changed");
    expect(html).toContain(">Try again</button>");
    expect(html).toContain('href="/control/sign-in"');
    expect(html).not.toContain("secret stack detail");
  });
});
