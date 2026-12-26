import { describe, expect, it } from "vitest";
import { columnsMenuHome } from "../src/components/ui/logic";

// B227 (mockup 02 "View: Default · Columns" at the right of the filter row)
describe("where a table's Columns menu goes", () => {
  it("stays in the table's own tools row when the page names no slot", () => {
    expect(columnsMenuHome(undefined, false, false)).toBe("table");
    expect(columnsMenuHome(undefined, true, false)).toBe("table");
  });
  it("waits for the first client render before choosing, so the server HTML and the first render agree", () => {
    expect(columnsMenuHome("tx-columns-slot", false, false)).toBe("wait");
  });
  it("goes to the page's slot once found", () => {
    expect(columnsMenuHome("tx-columns-slot", true, true)).toBe("slot");
  });
  it("falls back to the table when the page did not render the slot, so the menu is never lost", () => {
    expect(columnsMenuHome("tx-columns-slot", true, false)).toBe("table");
  });
});
