/**
 * WOW 1 (master prompt v3 §3): pasting wallet addresses auto-detects Ethereum vs Tron and the stablecoins read on each.
 * Addresses here are derived from fixed fictional bytes, not anyone's real wallet.
 */
import { describe, expect, it } from "vitest";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { MAX_WALLETS, detectWallet, isSolanaAddress, parseWallets, tokensOn, walletAddressHint } from "../../../src/lib/clearline/onboarding/wallets";
import { base58Encode, tronHexToBase58 } from "../../../src/lib/clearline/merchant/chain/base58";
import { USDC_SOLANA_MINT } from "../../../src/lib/clearline/merchant/chain/networks";
import { USDT_ETHEREUM, USDT_TRON } from "../../../src/lib/clearline/merchant/config";

const LOWER = "0x" + "ab12cd34ef".repeat(4);
function checksum(addr: string): string {
  const a = addr.slice(2).toLowerCase(), h = bytesToHex(keccak_256(utf8ToBytes(a)));
  return "0x" + [...a].map((c, i) => (/[a-f]/.test(c) && parseInt(h[i], 16) >= 8 ? c.toUpperCase() : c)).join("");
}
const CHECKSUMMED = checksum(LOWER);
const TRON = tronHexToBase58("11".repeat(20));

describe("detectWallet", () => {
  it("reads an Ethereum address as Ethereum with USDC and USDT", () => {
    const w = detectWallet(`  ${CHECKSUMMED} `);
    expect(w).toMatchObject({ network: "ethereum", address: LOWER, tokens: ["USDC", "USDT"], summary: "Ethereum wallet · reading USDC and USDT" });
  });
  it("accepts all-lowercase Ethereum addresses (no checksum to check)", () => {
    expect(detectWallet(LOWER)).toMatchObject({ network: "ethereum" });
  });
  it("rejects a mixed-case Ethereum address whose checksum fails", () => {
    const i = [...CHECKSUMMED].findIndex((c, k) => k > 1 && /[A-F]/.test(c));
    expect(i).toBeGreaterThan(1);
    const broken = CHECKSUMMED.slice(0, i) + CHECKSUMMED[i].toLowerCase() + CHECKSUMMED.slice(i + 1);
    expect(detectWallet(broken)).toMatchObject({ message: expect.stringContaining("fails its checksum") });
  });
  it("explains a short Ethereum address", () => {
    expect(detectWallet(LOWER.slice(0, 40))).toMatchObject({ message: expect.stringContaining("this one has 38") });
  });
  it("refuses the zero address", () => {
    expect(detectWallet("0x" + "0".repeat(40))).toMatchObject({ message: expect.stringContaining("zero address") });
  });
  it("reads a Tron address as Tron with the tokens Clearline reads there", () => {
    expect(detectWallet(TRON)).toMatchObject({ network: "tron", address: TRON, tokens: tokensOn("tron") });
    expect(tokensOn("tron")).toEqual(["USDT"]);
  });
  it("rejects a Tron address with a mistyped character", () => {
    const last = TRON[33] === "a" ? "b" : "a";
    expect(detectWallet(TRON.slice(0, 33) + last)).toMatchObject({ message: expect.stringContaining("fails its checksum") });
  });
  it("tells the person a token contract is not a wallet", () => {
    expect(detectWallet(USDT_ETHEREUM.toLowerCase())).toMatchObject({ message: expect.stringContaining("USDT token contract on Ethereum") });
    expect(detectWallet(USDT_TRON)).toMatchObject({ message: expect.stringContaining("USDT token contract on Tron") });
  });
  it("names the two supported networks for anything else", () => {
    expect(detectWallet("bc1qxyz")).toMatchObject({ message: expect.stringContaining("Ethereum (0x…) or Tron (T…)") });
  });
});

describe("parseWallets", () => {
  it("splits on lines, commas, semicolons and spaces, keeps order, counts duplicates once", () => {
    const r = parseWallets(`${CHECKSUMMED}\n${TRON}, ${LOWER}; nonsense`);
    expect(r.wallets.map((w) => w.network)).toEqual(["ethereum", "tron"]);
    expect(r.duplicates).toBe(1);
    expect(r.problems).toEqual([{ input: "nonsense", message: expect.any(String) }]);
  });
  it("refuses more than MAX_WALLETS instead of silently dropping some", () => {
    const r = parseWallets(Array.from({ length: MAX_WALLETS + 1 }, () => LOWER).join("\n"));
    expect(r.wallets).toEqual([]);
    expect(r.problems[0].message).toContain(`up to ${MAX_WALLETS}`);
  });
  it("returns nothing for an empty paste", () => {
    expect(parseWallets("  \n ")).toEqual({ wallets: [], problems: [], duplicates: 0 });
  });
});

describe("Solana wallets (B175): only when the scheduled pass would follow them", () => {
  const SOL = base58Encode(Uint8Array.from({ length: 32 }, (_, i) => i + 1)); // fictional 32 bytes, nobody's wallet
  const SHORT = base58Encode(Uint8Array.from({ length: 31 }, (_, i) => 200 - i)); // base58, but 31 bytes
  const TRON = tronHexToBase58("41" + "cd".repeat(20));

  it("tells a 32-byte account from TRON and from a 31-byte string", () => {
    expect(isSolanaAddress(SOL)).toBe(true);
    expect(isSolanaAddress(SHORT)).toBe(false);
    expect(isSolanaAddress(TRON)).toBe(false); // 25 bytes
    expect(isSolanaAddress(LOWER)).toBe(false);
  });

  it("off (the default): a Solana address is a plain sentence, never a wallet", () => {
    const r = detectWallet(SOL);
    expect(r).toEqual({ input: SOL, message: "This looks like a Solana address. Clearline does not follow Solana wallets yet, so it was not added." });
    expect(parseWallets(`${SOL}\n${LOWER}`).wallets.map((w) => w.network)).toEqual(["ethereum"]);
  });

  it("on: listed as given (case kept), USDC only, duplicates counted once; TRON and Ethereum unchanged", () => {
    const p = parseWallets(`${SOL}, ${SOL} ${TRON}\n${LOWER}`, { solana: true });
    expect(p.wallets.map((w) => [w.network, w.address])).toEqual([["solana", SOL], ["tron", TRON], ["ethereum", LOWER]]);
    expect(p.wallets[0].summary).toBe("Solana wallet · reading USDC");
    expect(tokensOn("solana")).toEqual(["USDC"]);
    expect(p.duplicates).toBe(1);
  });

  it("the USDC mint pasted by mistake is refused whether Solana is on or off", () => {
    for (const solana of [false, true]) {
      expect(detectWallet(USDC_SOLANA_MINT, { solana })).toEqual({ input: USDC_SOLANA_MINT, message: "This is the USDC token contract on Solana, not a wallet. Paste the address your customers pay into." });
    }
  });

  it("anything else says which three networks are read when on", () => {
    expect(detectWallet(SHORT, { solana: true })).toEqual({ input: SHORT, message: "Not an Ethereum (0x…), Tron (T…) or Solana address. Check it was copied in full." });
  });
});

describe("the hint under Wallet addresses (B178)", () => {
  it("names Solana only while Solana addresses are accepted", () => {
    const solanaAddress = base58Encode(new Uint8Array(32).fill(7));
    expect(walletAddressHint()).toBe("Public addresses only, up to 50, separated by new lines, commas or spaces. Ethereum 0x… or Tron T…");
    expect(walletAddressHint({ solana: true })).toBe("Public addresses only, up to 50, separated by new lines, commas or spaces. Ethereum 0x…, Tron T… or Solana");
    // the hint and the parser agree: Solana is refused while off, accepted while on
    expect(parseWallets(solanaAddress).wallets).toHaveLength(0);
    expect(parseWallets(solanaAddress, { solana: true }).wallets.map((w) => w.network)).toEqual(["solana"]);
    expect(walletAddressHint()).toContain(`up to ${MAX_WALLETS}`);
  });
});
