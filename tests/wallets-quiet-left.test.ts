import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// B416 (mockup 06-wallets, design source: `<th>Last block</th><th>Lag</th>` with no right-align class, and
// `<td class="sub">USDC</td>`): Last block and Lag sit at the left of their columns, and the token names are quiet text.
const page = readFileSync(path.resolve(__dirname, "../src/app/control/merchant/wallets/page.tsx"), "utf8");
const col = (id: string) => page.split("\n").find((l) => l.includes(`{ id: "${id}", header:`) && (id !== "block" || l.includes("Last block"))) ?? "";

describe("Wallets: Last block and Lag left-aligned, tokens quiet (B416)", () => {
  it("Last block and Lag are not right-aligned number columns", () => {
    expect(col("block")).toContain('"Last block"');
    expect(col("block")).not.toContain("numeric: true");
    expect(col("lag")).toContain('"Lag"');
    expect(col("lag")).not.toContain("numeric: true");
  });
  it("amounts and transfer counts stay right-aligned", () => {
    expect(col("amount")).toContain("numeric: true");
    expect(col("transfers")).toContain("numeric: true");
  });
  it("the token names are in the muted text colour", () => {
    expect(page).toMatch(/tokens: <>\{r\.tokens\.length \? <span className=\{s\.muted\} data-testid="wallet-tokens">/);
  });
});
