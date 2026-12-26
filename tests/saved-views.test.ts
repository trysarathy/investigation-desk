import { describe, expect, it } from "vitest";
import { addView, currentView, readViews, removeView, viewQuery } from "@/lib/clearline/merchant/saved-views";

describe("saved exception views", () => {
  it("keeps the page's own filters only, in one order; the Open tab is the default", () => {
    expect(viewQuery("sla=over&owner=me&status=open&next=https://evil.example")).toBe("owner=me&sla=over");
    expect(viewQuery("status=all")).toBe("status=all");
  });
  it("names the button from the filters", () => {
    expect([currentView([], ""), currentView([], "owner=me"), currentView([], "type=x"), currentView([{ name: "Late", query: "type=x" }], "type=x")]).toEqual(["All open", "Assigned to me", "Custom", "Late"]);
  });
  it("calls Me and unassigned \"My queue\", as mockup 05's chip does, and names the 2-day age filter (B235)", () => {
    expect([currentView([], "owner=mine"), currentView([], "sla=2d"), currentView([], "owner=none"), currentView([], "sla=over")]).toEqual(["My queue", "Older than 2 days", "Unassigned", "Over target"]);
    expect(addView([], "assigned to ME", "")).toHaveProperty("error");
  });
  it("saves, replaces under the same name, removes, and refuses a built-in or empty name", () => {
    const a = addView([], "  Tron  late ", "entity=E1");
    expect(a).toEqual({ views: [{ name: "Tron late", query: "entity=E1" }] });
    const v = (a as { views: { name: string; query: string }[] }).views;
    expect(addView(v, "tron LATE", "owner=me")).toEqual({ views: [{ name: "tron LATE", query: "owner=me" }] });
    expect(removeView(v, "Tron late")).toEqual([]);
    expect(addView(v, "my queue", "")).toHaveProperty("error");
    expect(addView(v, "  ", "")).toHaveProperty("error");
    expect(addView(Array.from({ length: 20 }, (_, i) => ({ name: `v${i}`, query: "" })), "one more", "")).toHaveProperty("error");
  });
  it("ignores a broken or changed stored value", () => {
    expect([readViews(null), readViews("{"), readViews('{"a":1}'), readViews('[null,{"name":3},{"name":"ok","query":"owner=me&x=1"}]')]).toEqual([[], [], [], [{ name: "ok", query: "owner=me" }]]);
  });
});

describe("saved transaction views (mockup 02-transactions, View: Default)", () => {
  it("keeps the Transactions filters and the status tab, never the page, the open panel or another address", () => {
    expect(viewQuery("page=3&open=ORD-1&token=USDC&network=base&result=exception&next=https://evil.example", "transactions")).toBe("result=exception&network=base&token=USDC");
    expect(viewQuery("owner=me&sla=over", "transactions")).toBe("");
  });
  it("names the button Default with no filters, and from its own built-ins only", () => {
    expect([currentView([], "", "transactions"), currentView([], "result=suggested_for_review", "transactions"), currentView([], "minAge=7&result=exception&page=2", "transactions"), currentView([], "owner=me", "transactions")])
      .toEqual(["Default", "Needs review", "Exceptions older than 7 days", "Default"]);
  });
  it("refuses a Transactions built-in name but allows an Exceptions one", () => {
    expect(addView([], "default", "token=USDT", "transactions")).toHaveProperty("error");
    expect(addView([], "My queue", "token=USDT", "transactions")).toEqual({ views: [{ name: "My queue", query: "token=USDT" }] });
  });
  it("drops another screen's filters from a stored view", () => {
    expect(readViews('[{"name":"x","query":"owner=me&token=USDT"}]', "transactions")).toEqual([{ name: "x", query: "token=USDT" }]);
  });
});
