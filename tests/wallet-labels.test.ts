import { describe, expect, it } from "vitest";
import { walletLabeller } from "@/lib/clearline/merchant/wallet-labels";

const label = walletLabeller([
  { entityId: "ENT-SG-01", network: "ethereum", address: "0xAbCdEf0000000000000000000000000000001234", label: "Collections – ETH" },
  { entityId: "ENT-SG-01", network: "tron", address: "TQx4abcdefghijklmnopqrstuvwxyz7Vn9", label: "Treasury – Tron" },
]);

describe("wallet labels for the Transactions To column (v4 M3b)", () => {
  it("matches EVM addresses case-insensitively", () => {
    expect(label("ENT-SG-01", "ethereum", "0xabcdef0000000000000000000000000000001234")).toBe("Collections – ETH");
  });
  it("matches Tron addresses exactly (base58 is case-sensitive)", () => {
    expect(label("ENT-SG-01", "tron", "TQx4abcdefghijklmnopqrstuvwxyz7Vn9")).toBe("Treasury – Tron");
    expect(label("ENT-SG-01", "tron", "tqx4abcdefghijklmnopqrstuvwxyz7vn9")).toBeNull();
  });
  it("never lends another entity's or another network's label", () => {
    expect(label("ENT-AE-01", "ethereum", "0xabcdef0000000000000000000000000000001234")).toBeNull();
    expect(label("ENT-SG-01", "base", "0xabcdef0000000000000000000000000000001234")).toBeNull();
  });
});
