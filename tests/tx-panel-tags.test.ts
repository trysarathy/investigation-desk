import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// B417 (mockup 03-transaction-detail-dark, design source `.st{font-size:11.5px;padding:2px 7px;border-radius:4px;
// font-weight:500}`, `<span class="st s-e"><span class="sd"></span>Underpaid −12.40</span><span class="st s-n">INV-20481</span>`):
// the payment panel's chips are square tinted tags; only the decision (the first chip) has a dot.
const css = readFileSync(path.resolve(__dirname, "../src/components/merchant/merchant.module.css"), "utf8");
const panel = readFileSync(path.resolve(__dirname, "../src/components/merchant/tx-panel.tsx"), "utf8");
const rule = (sel: string) => {
  const i = css.indexOf(`${sel} {`);
  return i < 0 ? "" : css.slice(i, css.indexOf("}", i));
};

describe("Payment panel chips as the mockup's tags (B417)", () => {
  it("every panel chip has 4 px corners, no outline and the 11.5 px medium text", () => {
    const r = rule(".txPanelChips > .chip");
    expect(r).toContain("border-radius: 4px");
    expect(r).toContain("border-color: transparent");
    expect(r).toContain("font-size: 11.5px");
    expect(r).toContain("font-weight: 500");
    expect(r).toContain("padding: 2px 7px");
  });
  it("only the first chip, the decision, gets the 6 px dot in its text colour", () => {
    const r = rule(".txPanelChips > .chip:first-child::before");
    expect(r).toContain("width: 6px");
    expect(r).toContain("background: currentColor");
    expect(css).not.toMatch(/\.txPanelChips > \.chip::before/);
  });
  it("a chip with no tone takes the mockup's neutral tint", () => {
    expect(rule(".txPanelChips > .chip:not(.chipOk, .chipWarn, .chipInfo, .chipAmber)")).toContain("var(--cl-st-diff-bg)");
  });
  it("the decision chip is the panel's first chip", () => {
    expect(panel).toMatch(/<p className=\{m\.txPanelChips\}><DecisionChip /);
  });
});
