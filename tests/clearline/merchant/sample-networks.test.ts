/** v4 M4: Base and Solana are on for a sample company only, and the recorded chain client serves them only when told to. */
import { describe, expect, it } from "vitest";
import { NETWORKS, normAddress } from "../../../src/lib/clearline/merchant/config";
import { networksForMode, SAMPLE_COMPANY_DEPTHS } from "../../../src/lib/clearline/merchant/sample-networks";
import { RecordingChainClient } from "../../../src/lib/clearline/merchant/chain";
import { USDC_BASE, USDC_POLYGON } from "../../../src/lib/clearline/merchant/chain/networks";

const on = (mode: string | null | undefined) => networksForMode(mode, NETWORKS).filter((n) => n.enabled).map((n) => n.network).sort();

describe("networksForMode", () => {
  it("changes nothing for a live, demo, sample or unknown workspace", () => {
    for (const mode of ["live", "demo", "sample", "something-else", null, undefined]) expect(networksForMode(mode, NETWORKS), String(mode)).toEqual(NETWORKS);
    expect(on("live")).toEqual(["ethereum", "tron"]);
  });
  it("switches on Base and Solana, and nothing else, for a sample company", () => {
    expect(on("sample_company")).toEqual(["base", "ethereum", "solana", "tron"]);
  });
  it("only ever raises a stored depth", () => {
    const rows = [{ network: "base", confirmationsRequired: 9_000, enabled: false }, { network: "solana", confirmationsRequired: 1, enabled: false }, { network: "tron", confirmationsRequired: 19, enabled: true }];
    expect(networksForMode("sample_company", rows).map((r) => r.confirmationsRequired)).toEqual([9_000, SAMPLE_COMPANY_DEPTHS.solana, 19]);
  });
  it("leaves the given rows as they were", () => {
    const before = structuredClone(NETWORKS);
    networksForMode("sample_company", NETWORKS);
    expect(NETWORKS).toEqual(before);
  });
});

describe("the recorded chain client", () => {
  const to = "0x00000000000000000000000000000000000000b1", from = "0x00000000000000000000000000000000000000a1";
  const xfer = (network: string, tokenContract: string, confirmations: number, h: string) => ({
    network, txHash: `0x${h.repeat(64)}`, logIndex: 0, tokenContract, claimedSymbol: "USDC", from, to, amountBaseUnits: "125000000", decimals: 6, block: 61_000_000, timestamp: "2026-12-01T03:00:00.000Z", confirmations,
  });
  const recording = { label: "Test mode · illustrative data", transfers: [xfer("base", USDC_BASE, 6_000, "a"), xfer("base", USDC_BASE, 5_999, "b"), xfer("polygon", USDC_POLYGON, 500, "c")] };
  const read = (o: object, network: "base" | "polygon") => new RecordingChainClient(recording, { now: "2026-12-02T00:00:00.000Z", ...o }).incoming(network, to, 0, Date.parse("2026-12-02T00:00:00.000Z"));
  const sample = { networks: networksForMode("sample_company", NETWORKS) };

  it("by default a Base transfer is not a payment", async () => {
    expect(await read({}, "base")).toMatchObject({ status: "ok", transfers: [] });
  });
  it("for a sample company it is, and it is final only at 6,000 confirmations", async () => {
    const r = await read(sample, "base");
    if (r.status !== "ok") throw new Error(r.status);
    expect(r.transfers.map((t) => [t.network, t.symbol, t.amountBaseUnits, t.finalised])).toEqual([["base", "USDC", 125_000_000n, true], ["base", "USDC", 125_000_000n, false]]);
  });
  it("Polygon, still switched off, gives no payment even to a sample company", async () => {
    expect(await read(sample, "polygon")).toMatchObject({ status: "ok", transfers: [] });
  });
});

it("a Solana address keeps its letter case (two addresses can differ only by case); an EVM one does not", () => {
  expect(normAddress("solana", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  expect(normAddress("base", USDC_BASE)).toBe(USDC_BASE.toLowerCase());
});
