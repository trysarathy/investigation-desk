import { describe, expect, it } from "vitest";
import { addView, currentView, readViews, removeView, viewQuery } from "@/lib/clearline/merchant/saved-views";

describe("saved exception views", () => {
  it("keeps the page's own filters only, in one order; the Open tab is the default", () => {
    expect(viewQuery("sla=over&owner=me&status=open&next=https://evil.example")).toBe("owner=me&sla=over");
    expect(viewQuery("status=all")).toBe("status=all");
  });
  it("names the button from the filters", () => {
    expect([currentView([], ""), currentView([], "owner=me"), currentView([], "type=x"), currentView([{ name: "Late", query: "type=x" }], "type=x")]).toEqual(["All open", "My queue", "Custom", "Late"]);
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
