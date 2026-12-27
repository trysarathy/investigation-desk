/** v4 M1 (B240): the Wallets "Custodian" tab shows stored custodian and exchange movements exactly. Illustrative data. */
import { describe, expect, it } from "vitest";
import { OFFCHAIN_CSV_HEADER, offchainCsvRows, offchainLines } from "../src/lib/clearline/merchant/offchain-view";

const base = { entityId: "ENT-SG-01", kind: "custodian", source: "Custody vault 3 (fictional)", externalId: "cv-1", account: "Vault 3", direction: "in", symbol: "USDC", decimals: 6,
  amountBaseUnits: "9007199254740993", network: "ethereum", txHash: "0xabc", counterparty: null, occurredAt: "2026-11-03T09:15:00.000Z" };

describe("Custodian tab lines", () => {
  it("keep every digit beyond 2^53, say the direction in words and keep a missing value missing", () => {
    const [a, b] = offchainLines([base, { ...base, kind: "exchange", externalId: "ex-2", direction: "out", symbol: "USDT", amountBaseUnits: "12500000", network: null, txHash: null }]);
    expect(a).toMatchObject({ kind: "Custodian", direction: "Received", amount: "9007199254.740993", network: "ethereum", counterparty: null });
    expect(b).toMatchObject({ kind: "Exchange", direction: "Sent", amount: "12.500000", symbol: "USDT", network: null, txHash: null });
    expect(a.key).not.toBe(b.key);
  });

  it("refuse a stored amount that is not base units rather than show a wrong one", () => {
    expect(() => offchainLines([{ ...base, amountBaseUnits: "1.5" }])).toThrow(/Not base units/);
  });

  it("export the same rows as on screen, exact amounts, empty cells for missing values", () => {
    const rows = offchainCsvRows(offchainLines([{ ...base, network: null, txHash: null }]));
    expect(rows[0]).toEqual(OFFCHAIN_CSV_HEADER);
    expect(rows[1]).toEqual(["2026-11-03T09:15:00.000Z", "Custodian", "Custody vault 3 (fictional)", "Vault 3", "cv-1", "Received", "9007199254.740993", "USDC", "", "", "", "ENT-SG-01"]);
  });
});
