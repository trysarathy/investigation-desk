import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// B414 (mockup 07-developers): the Webhook endpoints and Recent deliveries cards sit side by side and end on the same
// line. With `align-items: start` the shorter one stopped early (an empty Recent deliveries card ended ~100 px above
// its neighbour at 1440 px).
const css = readFileSync(path.resolve(__dirname, "../src/components/merchant/developers.module.css"), "utf8");
const page = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/developers/page.tsx"), "utf8");

describe("Developers: the two webhook cards are the same height (B414)", () => {
  const hooks = css.match(/^\.hooks \{[^}]*\}/m)?.[0] ?? "";
  it("stretches both cards of the two-column grid to the taller one", () => {
    expect(hooks).toContain("align-items: stretch;");
    expect(hooks).not.toContain("align-items: start");
  });
  it("keeps the deliveries list's own scroll cap, so stretching cannot grow it without end", () => {
    expect(css).toMatch(/\.tries \{ max-height: 420px; overflow-y: auto; \}/);
  });
  it("both cards are direct children of the grid", () => {
    expect(page).toMatch(/<div className=\{d\.hooks\} id="webhooks"><Endpoints [^>]*\/><Deliveries [^>]*\/><\/div>/);
  });
});
