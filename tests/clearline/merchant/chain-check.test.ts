/**
 * feat/chain-live: the chain-check summary (allowlist, decimals, confirmations, network). Pure; fictional amounts on the
 * real public token contracts the allowlist names.
 */
import { describe, expect, it } from "vitest";
import { allowlistedToken, classifyTransfer, unitsToDecimal } from "../../../src/lib/clearline/merchant/chain/check";
import { USDC_ETHEREUM, USDT_ETHEREUM, USDT_TRON } from "../../../src/lib/clearline/merchant/config";

const FAKE_ETH = "0x1111111111111111111111111111111111111111";
const FAKE_TRON = "TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf";
const ok = { confirmations: 100n, finalised: true };

describe("allowlist", () => {
  it("knows exactly USDT and USDC on Ethereum and USDT on Tron", () => {
    expect(allowlistedToken("ethereum", USDT_ETHEREUM)?.symbol).toBe("USDT");
    expect(allowlistedToken("ethereum", USDC_ETHEREUM.toLowerCase())?.symbol).toBe("USDC"); // EVM: any letter case
    expect(allowlistedToken("tron", USDT_TRON)?.symbol).toBe("USDT");
    expect(allowlistedToken("tron", USDT_TRON.toLowerCase())).toBeUndefined(); // TRON base58 is case-sensitive
    expect(allowlistedToken("tron", USDC_ETHEREUM)).toBeUndefined(); // the Ethereum contract on another network
  });

  it("a transfer on an unknown contract is a counterfeit token, whatever it claims to be, and gets no amount", () => {
    const eth = classifyTransfer({ network: "ethereum", tokenContract: FAKE_ETH, amountBaseUnits: 1_000_000n, ...ok }, "ethereum", 12n);
    const tron = classifyTransfer({ network: "tron", tokenContract: FAKE_TRON, amountBaseUnits: 1_000_000n, ...ok }, "tron", 19n);
    expect([eth, tron]).toEqual([{ finding: "counterfeit_token" }, { finding: "counterfeit_token" }]);
  });
});

describe("decimals", () => {
  it("applies the allowlist's 6 decimals (never a claimed value), as a decimal string", () => {
    expect(classifyTransfer({ network: "tron", tokenContract: USDT_TRON, amountBaseUnits: 1_234_567_890n, ...ok }, "tron", 19n)).toMatchObject({ finding: "ok", amount: "1234.56789" });
    expect(classifyTransfer({ network: "ethereum", tokenContract: USDC_ETHEREUM, amountBaseUnits: 1n, ...ok }, "ethereum", 12n).amount).toBe("0.000001");
    expect(unitsToDecimal(500_000_000n, 6)).toBe("500");
    expect(unitsToDecimal(10n ** 30n + 1n, 18)).toBe("1000000000000.000000000000000001"); // no float rounding
  });
});

describe("finality and network", () => {
  it("needs the minimum confirmations AND the reader's finality before final", () => {
    const base = { network: "ethereum" as const, tokenContract: USDT_ETHEREUM, amountBaseUnits: 5_000_000n };
    expect(classifyTransfer({ ...base, confirmations: 11n, finalised: true }, "ethereum", 12n).finding).toBe("not_final");
    expect(classifyTransfer({ ...base, confirmations: 64n, finalised: false }, "ethereum", 12n).finding).toBe("not_final");
    expect(classifyTransfer({ ...base, confirmations: 12n, finalised: true }, "ethereum", 12n).finding).toBe("ok");
  });

  it("an allowlisted token on another network than the payment's is a wrong-network transfer", () => {
    expect(classifyTransfer({ network: "ethereum", tokenContract: USDT_ETHEREUM, amountBaseUnits: 5_000_000n, ...ok }, "tron", 19n)).toMatchObject({ finding: "wrong_network", amount: "5" });
  });
});
