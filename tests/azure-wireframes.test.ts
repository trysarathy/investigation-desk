import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Guards the coded wireframes for screens A, B and C (docs/design/wireframes).
// They are static HTML, so these checks are textual: the honest labels stay,
// every colour comes from the Azure tokens, and the keyboard model is shown.
const dir = join(__dirname, "..", "docs", "design", "wireframes");
const read = (f: string) => readFileSync(join(dir, f), "utf8");
const pages = ["cockpit.html", "payment.html", "exceptions.html"];

describe("Azure wireframes", () => {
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

  it("the stylesheet uses only Azure tokens for colour", () => {
    const css = read("wireframes.css");
    expect(css).toContain("src/styles/azure-tokens.css");
    expect(css).not.toMatch(/--ld-/);
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  });

  it("the exceptions queue shows every shortcut the brief asks for", () => {
    const html = read("exceptions.html");
    for (const k of ["J", "K", "Enter", "A", "R", "N", "E", "Z", "Ctrl", "?"]) {
      expect(html).toContain(`<kbd>${k}</kbd>`);
    }
    expect(html).toMatch(/undone for 30 seconds/);
  });

  it("the payment page separates proven, claimed and pending links", () => {
    const html = read("payment.html");
    expect(html).toContain("l-claimed");
    expect(html).toContain("l-pending");
    expect(html).not.toMatch(/onchain|on-chain/);
  });

  it.each(pages)("%s uses the v2 navigation groups (decision D2)", (f) => {
    const html = read(f);
    for (const g of ["Close", "Payments", "Exceptions", "Batches", "Evidence", "Connect", "Admin"]) {
      expect(html).toContain(`<h2 id="g-${g.toLowerCase()}">${g}</h2>`);
    }
    expect(html).toMatch(/Data as of/);
  });

  it("confidence is a level with reasons, never a number (decision D4)", () => {
    const html = read("payment.html");
    expect(html).toMatch(/Confidence: (High|Medium|Low)</);
    expect(html).toContain('class="for"');
    expect(html).toContain('class="against"');
    expect(html).toMatch(/What would change this/);
    expect(html).not.toMatch(/class="(plus|minus)"|[+\u2212-]\d+\.\d(?=<\/span><span>)|\d+(\.\d+)?\s*%\s*(confiden|likely|probab)/i);
  });
});
