import { describe, expect, it } from "vitest";
import { fromNamesPayer, mayNamePayer } from "@/lib/clearline/merchant/tx-from";

describe("B224 Transactions From names the payer only on matched rows", () => {
  it("names the customer of a matched payment, trimmed", () => {
    expect(fromNamesPayer(" Lumen Retail (fictional) ", "matched")).toBe("Lumen Retail (fictional)");
    expect(fromNamesPayer("Harbor Goods (fictional)", "matched_with_difference")).toBe("Harbor Goods (fictional)");
  });
  it("keeps the address for a suggestion, an exception or no customer on file", () => {
    expect(fromNamesPayer("Lumen Retail", "suggested_for_review")).toBeNull();
    expect(fromNamesPayer("Lumen Retail", "exception")).toBeNull();
    expect(fromNamesPayer("   ", "matched")).toBeNull();
    expect(fromNamesPayer(null, "matched")).toBeNull();
    expect(fromNamesPayer(undefined, "matched")).toBeNull();
  });
  it("reads customers only for the decisions it may name", () => {
    expect(["matched", "matched_with_difference", "exception", "suggested_for_review"].filter(mayNamePayer)).toEqual(["matched", "matched_with_difference"]);
  });
});
