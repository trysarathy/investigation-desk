/** v4 M3b (mockup 06-wallets-dark "Import CSV", B217): the wallet CSV reader. Fictional addresses only. */
import { describe, expect, it } from "vitest";
import { csvCells, parseWalletCsv } from "../src/lib/clearline/onboarding/wallet-csv";

const ETH = `0x${"12".repeat(20)}`, ETH2 = `0x${"34".repeat(20)}`;
const TRON = "TJCnKsPa7y5okkXvQAidZBzqx3QyQ6sxMW"; // a valid-checksum fictional TRON address (also used in other tests)

describe("parseWalletCsv", () => {
  it("reads label and address in any order, ignores other columns, keeps each row's label", () => {
    const r = parseWalletCsv(`Chain,Address,Label,Note\nEthereum,${ETH},Collections – ETH,first\nTron,${TRON},"Treasury, Tron",x\n`);
    expect(r.problems).toEqual([]);
    expect(r.rows.map((x) => [x.row, x.label, x.wallet.network, x.wallet.address])).toEqual([
      [2, "Collections – ETH", "ethereum", ETH], [3, "Treasury, Tron", "tron", TRON]]);
  });

  it("accepts semicolons, a byte-order mark and the header names wallet / name", () => {
    const r = parseWalletCsv(`\uFEFFName;Wallet\r\nOps;${ETH.toUpperCase().replace("0X", "0x")}\r\n`);
    expect(r.problems).toEqual([]);
    expect(r.rows[0]).toMatchObject({ label: "Ops", wallet: { address: ETH } });
  });

  it("counts the same wallet with the same label once, and calls two labels for one wallet a problem", () => {
    const r = parseWalletCsv(`label,address\nA,${ETH}\nA,${ETH}\nB,${ETH}\nC,${ETH2}`);
    expect(r.duplicates).toBe(1);
    expect(r.problems).toEqual(["Row 4: the same wallet as row 2 with another label. Keep one row for it."]);
    expect(r.rows.map((x) => x.label)).toEqual(["A", "C"]);
  });

  it("says each problem with its row number", () => {
    const r = parseWalletCsv(`label,address\n,${ETH}\nShort,0x123\nNo address,\n${"x".repeat(81)},${ETH2}`);
    expect(r.rows).toEqual([]);
    expect(r.problems[0]).toMatch(/^Row 2: no label/);
    expect(r.problems[1]).toMatch(/^Row 3: Ethereum addresses are 0x followed by 40 characters/);
    expect(r.problems[2]).toBe("Row 4: no address.");
    expect(r.problems[3]).toMatch(/^Row 5: the label is longer than 80/);
  });

  it("refuses a file without the two columns, an empty file, and more than 50 wallets", () => {
    expect(parseWalletCsv(`address\n${ETH}`).problems).toEqual(["The first row needs a column named label. For example: label,address"]);
    expect(parseWalletCsv("\n\n").problems[0]).toMatch(/empty/);
    expect(parseWalletCsv("label,address\n").problems[0]).toMatch(/no wallets under it/);
    const many = Array.from({ length: 51 }, (_, i) => `W${i},0x${i.toString(16).padStart(40, "1")}`).join("\n");
    expect(parseWalletCsv(`label,address\n${many}`).problems).toEqual(["The file has 51 wallets; import up to 50 at a time."]);
  });

  it("does not list a Solana address while Solana is off", () => {
    const sol = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
    expect(parseWalletCsv(`label,address\nS,${sol}`).problems[0]).toMatch(/^Row 2: This looks like a Solana address/);
    expect(parseWalletCsv(`label,address\nS,${sol}`, { solana: true }).rows[0].wallet.network).toBe("solana");
  });
});

describe("csvCells", () => {
  it("handles quotes and doubled quotes", () => {
    expect(csvCells(`"a ""b""",c, d `, ",")).toEqual(['a "b"', "c", "d"]);
  });
});
