import { describe, expect, it } from "vitest";
import { closeDrawerHref, drawerHref, matchReasons, rowAnchor } from "@/lib/clearline/merchant/evidence-drawer";

describe("evidence drawer links (D4: URL-addressable, keeps filters and the row position)", () => {
  it("opens with ?evidence= and a row fragment, keeping the other filters", () => {
    expect(drawerHref("/control/merchant/month-end", { entity: "ENT-SG-01", month: "2026-11" }, "BK-24823"))
      .toBe("/control/merchant/month-end?entity=ENT-SG-01&month=2026-11&evidence=BK-24823#ev-BK-24823");
  });
  it("switching rows replaces the open one", () => {
    expect(drawerHref("/p", { evidence: "A", month: "2026-11" }, "B")).toBe("/p?month=2026-11&evidence=B#ev-B");
  });
  it("closing drops only the evidence parameter and returns to the row", () => {
    expect(closeDrawerHref("/p", { evidence: "A", month: "2026-11" }, "A")).toBe("/p?month=2026-11#ev-A");
    expect(closeDrawerHref("/p", { evidence: "A" }, "A")).toBe("/p#ev-A");
  });
  it("row anchors are safe ids", () => {
    expect(rowAnchor("BK 1/2")).toBe("ev-BK_1_2");
  });
});

describe("match reasons come only from the engine's stored history", () => {
  it("pass is +, fail is −, note is ·; empty details are dropped", () => {
    expect(matchReasons([{ outcome: "pass", detail: "Quote id matches" }, { outcome: "fail", detail: "Under by 12.40" }, { outcome: "note", detail: "Exchange sender" }, { outcome: "pass", detail: "" }]))
      .toEqual([{ sign: "+", text: "Quote id matches" }, { sign: "−", text: "Under by 12.40" }, { sign: "·", text: "Exchange sender" }]);
  });
});
