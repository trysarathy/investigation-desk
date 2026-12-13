import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Guards the coded wireframes for screens A, B and C (docs/design/wireframes).
// They are static HTML, so these checks are textual: the honest labels stay,
// every colour comes from the Ledger tokens, and the keyboard model is shown.
const dir = join(__dirname, "..", "docs", "design", "wireframes");
const read = (f: string) => readFileSync(join(dir, f), "utf8");
const pages = ["cockpit.html", "payment.html", "exceptions.html"];

describe("Ledger wireframes", () => {
  it.each(pages)("%s carries the fictional-data banner and a lang attribute", (f) => {
    const html = read(f);
    expect(html).toMatch(/<html lang="en"/);
    expect(html).toContain('class="banner"');
    expect(html).toMatch(/fictional data/i);
    expect(html).toContain("wireframes.css");
  });

  it.each(pages)("%s uses no raw colour values", (f) => {
    expect(read(f)).not.toMatch(/#[0-9a-fA-F]{3,8}\b(?![-\w])|rgba?\(|hsla?\(/);
  });

  it("the stylesheet uses only Ledger tokens for colour", () => {
    const css = read("wireframes.css");
    expect(css).toContain("ledger-tokens.css");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });

  it("the exceptions queue shows every shortcut the brief asks for", () => {
    const html = read("exceptions.html");
    for (const k of ["J", "K", "Enter", "A", "R", "N", "E", "?"]) {
      expect(html).toContain(`<kbd>${k}</kbd>`);
    }
    expect(html).toMatch(/undone for 30 seconds/);
  });

  it("the payment page separates proven, claimed and pending links", () => {
    const html = read("payment.html");
    expect(html).toContain("l-claimed");
    expect(html).toContain("l-pending");
    expect(html).toMatch(/Weights are illustrative/);
  });
});
