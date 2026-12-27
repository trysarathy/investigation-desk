/** v4 M1 (B240): the Wallets "Custodian" tab shows stored custodian and exchange movements exactly. Illustrative data. */
import { describe, expect, it } from "vitest";
import { OFFCHAIN_CSV_HEADER, chainHashKey, offchainCsvRows, offchainLines, offchainTransactionsHref, onChainState, type ChainFactSeen, type OnChainState } from "../src/lib/clearline/merchant/offchain-view";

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
    expect(rows[1]).toEqual(["2026-11-03T09:15:00.000Z", "Custodian", "Custody vault 3 (fictional)", "Vault 3", "cv-1", "Received", "9007199254.740993", "USDC", "", "", "No hash in the file", "", "ENT-SG-01"]);
  });
});

describe("what the chain shows for a custodian movement (B241)", () => {
  const fact = (o: Partial<ChainFactSeen> = {}): ChainFactSeen => ({ network: "ethereum", txHash: "0xABC", amountBaseUnits: "9007199254740993", decimals: 6, finalised: true, ...o });
  const state = (facts: ChainFactSeen[], o: { network?: string | null; txHash?: string | null } = {}) => onChainState({ ...base, ...o }, { ...base, ...o }, facts);

  it("is final only for the same network, hash (hex without case or 0x) and exact amount, from a final fact", () => {
    expect(state([fact()])).toBe("final");
    expect(state([fact({ txHash: "abc" })])).toBe("final");
    expect(state([fact({ finalised: false })])).toBe("not_final");
    expect(state([fact({ finalised: false }), fact()])).toBe("final");
  });

  it("compares amounts exactly across decimals, never as floats", () => {
    expect(state([fact({ amountBaseUnits: "9007199254740993000000000000", decimals: 18 })])).toBe("final");
    expect(state([fact({ amountBaseUnits: "9007199254740992" })])).toBe("amount_differs");
    expect(state([fact({ amountBaseUnits: "1" }), fact()])).toBe("final");
  });

  it("says not seen for another network or hash, and no hash when the file gives none", () => {
    expect(state([fact({ network: "base" })])).toBe("not_seen");
    expect(state([fact({ txHash: "0xabd" })])).toBe("not_seen");
    expect(state([])).toBe("not_seen");
    expect(state([fact()], { txHash: null })).toBe("no_hash");
    expect(state([fact()], { network: null })).toBe("no_hash");
  });

  it("compares a Solana signature exactly, case and all", () => {
    expect(chainHashKey("solana", "5xYz")).not.toBe(chainHashKey("solana", "5xyz"));
    expect(chainHashKey("tron", "0xAbC")).toBe(chainHashKey("tron", "abc"));
    expect(state([fact({ network: "solana", txHash: "5xYz" })], { network: "solana", txHash: "5xyz" })).toBe("not_seen");
  });

  it("lines carry the state and the CSV says it in words", () => {
    const [l] = offchainLines([base], [fact({ finalised: false })]);
    expect(l.onChain).toBe("not_final");
    expect(offchainCsvRows([l])[1][10]).toBe("On chain, not final yet");
  });
});

describe("offchainTransactionsHref (B244)", () => {
  const line = (onChain: OnChainState, network: string | null = "ethereum", txHash: string | null = "0xAbC123") => ({ onChain, network, txHash });
  it("links to Transactions searched by the hash when the chain shows the transaction", () => {
    expect(offchainTransactionsHref(line("final"))).toBe("/control/merchant/payments?search=abc123");
    expect(offchainTransactionsHref(line("not_final", "tron", "ABC123"))).toBe("/control/merchant/payments?search=abc123");
    expect(offchainTransactionsHref(line("amount_differs"))).toBe("/control/merchant/payments?search=abc123");
  });
  it("keeps a Solana signature exactly and encodes it", () => {
    expect(offchainTransactionsHref(line("final", "solana", "5xYz+/"))).toBe("/control/merchant/payments?search=5xYz%2B%2F");
  });
  it("gives no link when the chain does not show it", () => {
    expect(offchainTransactionsHref(line("not_seen"))).toBeNull();
    expect(offchainTransactionsHref(line("no_hash", null, null))).toBeNull();
    expect(offchainTransactionsHref(line("final", "ethereum", "0x"))).toBeNull();
  });
});
