import { describe, expect, it } from "vitest";
import { DEPTHS_CSV_HEADER, depthsCsvRows } from "../src/lib/clearline/merchant/depths-csv";
import { depthRows } from "../src/lib/clearline/merchant/wallets-view";
import { draftCell } from "../src/lib/clearline/exports/journal-drafts";

describe("Confirmation depth CSV rows (B166)", () => {
  it("the card's order, the badge's chain name, the depth as a plain number, the screen's words", () => {
    const shown = depthRows([
      { network: "ethereum", confirmationsRequired: 12, enabled: true },
      { network: "arbitrum-one", confirmationsRequired: 2500, enabled: false },
      { network: "base", confirmationsRequired: 1, enabled: true },
    ]);
    const rows = depthsCsvRows(shown);
    expect(rows[0]).toEqual([...DEPTHS_CSV_HEADER]);
    expect(rows.slice(1).map((r) => r[0])).toEqual(shown.map((d) => d.network));
    const by = new Map(rows.slice(1).map((r) => [r[0], r]));
    expect(by.get("ethereum")!.slice(2)).toEqual(["12", shown.find((d) => d.network === "ethereum")!.final, "yes"]);
    expect(by.get("arbitrum_one")!.slice(2)).toEqual(["2500", shown.find((d) => d.network === "arbitrum_one")!.final, "not yet"]);
    expect(by.get("base")![2]).toBe("1");
    for (const r of rows.slice(1)) expect(r[1]).not.toBe("");
  });
  it("no networks is the header only; a cell that looks like a formula is made safe by the caller", () => {
    expect(depthsCsvRows([])).toEqual([[...DEPTHS_CSV_HEADER]]);
    const [, r] = depthsCsvRows([{ network: "x", floor: "3 blocks", final: "=cmd()", enabled: true }]);
    expect(r).toEqual(["x", "x", "3", "=cmd()", "yes"]);
    expect(r.map(draftCell).join(",")).not.toMatch(/,=cmd/);
  });
});
