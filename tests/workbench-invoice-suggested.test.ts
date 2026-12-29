import { describe, expect, it } from "vitest";
import { invoiceSuggestions, type WbSuggestion } from "@/lib/clearline/merchant/workbench";

type S = Pick<WbSuggestion, "key" | "orderId" | "rule" | "band" | "closeCall">;
const s = (key: string, orderId: string, rule: S["rule"], band: S["band"], closeCall = false): S => ({ key, orderId, rule, band, closeCall });

// B287 (mockup 04): the open invoices' Suggested column shows a confidence before any payment is picked.
describe("the suggestion an open invoice shows", () => {
  it("shows one for every invoice a suggestion names, with no payment picked", () => {
    const m = invoiceSuggestions([s("p1", "INV-1", "reference", "High"), s("p2", "INV-2", "review", "Medium")], null);
    expect([...m.keys()]).toEqual(["INV-1", "INV-2"]);
    expect(m.get("INV-2")!.key).toBe("p2");
    expect(m.has("INV-3")).toBe(false);
  });
  it("prefers a rule that settles it, then the higher band, and puts a close call last", () => {
    expect(invoiceSuggestions([s("a", "INV-1", "review", "High"), s("b", "INV-1", "tolerance", "Medium")], null).get("INV-1")!.key).toBe("b");
    expect(invoiceSuggestions([s("a", "INV-1", "tolerance", "Medium"), s("b", "INV-1", "tolerance", "High")], null).get("INV-1")!.key).toBe("b");
    expect(invoiceSuggestions([s("a", "INV-1", "reference", "High", true), s("b", "INV-1", "review", "Low")], null).get("INV-1")!.key).toBe("b");
  });
  it("keeps the list's order on a tie", () => {
    expect(invoiceSuggestions([s("a", "INV-1", "reference", "High"), s("b", "INV-1", "reference", "High")], null).get("INV-1")!.key).toBe("a");
  });
  it("shows the picked payment's own suggestion on its invoice, and leaves the others as they were", () => {
    const list = [s("a", "INV-1", "reference", "High"), s("b", "INV-1", "review", "Low"), s("c", "INV-2", "tolerance", "Medium")];
    const m = invoiceSuggestions(list, "b");
    expect(m.get("INV-1")!.key).toBe("b");
    expect(m.get("INV-2")!.key).toBe("c");
  });
});
