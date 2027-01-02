import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// B413 (mockups 01–05): a page's buttons sit at the right end of its title row. When a long title and count wrap them
// under the title (Reconciliation at 1440 px), `justify-content: space-between` alone put them at the LEFT edge.
const css = readFileSync(path.resolve(__dirname, "../src/components/merchant/merchant.module.css"), "utf8");
const recon = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/reconciliation/page.tsx"), "utf8");

describe("title row buttons stay at the right when they wrap (B413)", () => {
  it("pushes the row's last item (the buttons) to the right edge on a desktop only", () => {
    expect(css).toMatch(/@media \(min-width: 861px\) \{ \.titleRow > :last-child:not\(:first-child\) \{ margin-left: auto; \} \}/);
  });
  it("keeps the one-line layout (space-between) unchanged", () => {
    expect(css).toMatch(/\.titleRow \{ display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between;/);
  });
  it("Reconciliation's buttons are the last item of its title row", () => {
    const row = recon.slice(recon.indexOf("className={m.titleRow}"), recon.indexOf("{/* B357"));
    expect(row.lastIndexOf("</h1>")).toBeGreaterThan(0);
    expect(row.lastIndexOf("</h1>")).toBeLessThan(row.indexOf("className={w.headActions}"));
  });
});
