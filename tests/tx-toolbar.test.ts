import { describe, expect, it } from "vitest";
import { CHAIN_OPTIONS, filterChips, moreFiltersActive } from "@/lib/clearline/merchant/tx-toolbar";

describe("Transactions toolbar (v4 M3b, mockup 02)", () => {
  it("offers every chain the readers know, by stored id, with the registry name", () => {
    const ids = CHAIN_OPTIONS.map(([id]) => id);
    expect(ids).toEqual(expect.arrayContaining(["ethereum", "base", "tron", "solana", "polygon", "arbitrum_one"]));
    expect(CHAIN_OPTIONS.find(([id]) => id === "arbitrum_one")?.[1]).toBe("Arbitrum One");
  });

  it("counts only the filters behind '+ Filter'", () => {
    expect(moreFiltersActive({})).toBe(0);
    expect(moreFiltersActive({ search: "x", network: "tron", token: "USDT", result: "exception" })).toBe(0);
    expect(moreFiltersActive({ entity: "NW-SG", minAge: "20", maxAge: " ", batch: "B-1" })).toBe(3);
  });

  it("makes one chip per active filter; removing it keeps the others and drops the page", () => {
    const chips = filterChips({ network: "base", token: "USDC", result: "exception", page: "3", difference: "underpayment" }, { differenceLabel: () => "Underpaid" });
    expect(chips.map((c) => c.label)).toEqual(["Chain: Base", "Token: USDC", "Difference: Underpaid"]);
    const chain = chips[0].removeHref;
    expect(chain.startsWith("/control/merchant/payments?")).toBe(true);
    const q = new URLSearchParams(chain.split("?")[1]);
    expect(q.get("network")).toBeNull();
    expect(q.get("page")).toBeNull();
    expect(q.get("token")).toBe("USDC");
    expect(q.get("result")).toBe("exception"); // the tab stays
  });

  it("shows age as one chip and removes both bounds together", () => {
    const [age] = filterChips({ minAge: "20", maxAge: "30" });
    expect(age.label).toBe("Age: 20–30 days");
    expect(age.removeHref).toBe("/control/merchant/payments");
    expect(filterChips({ minAge: "5" })[0].label).toBe("Age: ≥ 5 days");
    expect(filterChips({ maxAge: "9" })[0].label).toBe("Age: ≤ 9 days");
  });

  it("gives no chip for status (the tabs show it) and none for empty values", () => {
    expect(filterChips({ result: "matched", pending: "1", search: "  " })).toEqual([]);
  });
});

describe("Transactions toolbar Wallet and date chips (v4 M3b, mockup 02)", () => {
  it("names the wallet and shows the range as one chip; removing the date chip drops both ends", () => {
    const chips = filterChips({ wallet: "TQ1", dateFrom: "2026-11-01", dateTo: "2026-12-01", token: "USDT" }, { walletLabel: (a) => (a === "TQ1" ? "Treasury – Tron (TRON)" : undefined) });
    expect(chips.map((c) => c.label)).toEqual(["Token: USDT", "Wallet: Treasury – Tron (TRON)", "Dates: 1 Nov – 1 Dec"]);
    const dates = chips.find((c) => c.key === "dates")!.removeHref;
    expect(dates).toContain("wallet=TQ1");
    expect(dates).not.toContain("dateFrom");
    expect(dates).not.toContain("dateTo");
  });
  it("falls back to the address when the wallet has no name", () => {
    expect(filterChips({ wallet: "0xabc" }).map((c) => c.label)).toEqual(["Wallet: 0xabc"]);
  });
});
