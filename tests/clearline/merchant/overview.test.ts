import { describe, expect, it } from "vitest";
import { chainFactsOnce, connectorRows, depositWords, overviewKpis, receivedByChain, trimUnits, unreconciledSummary, unreconciledWords, type ChainFact } from "@/lib/clearline/merchant/overview";

const f = (o: Partial<ChainFact>): ChainFact => ({ network: "base", txHash: "0xaa", logIndex: 0, amountBaseUnits: "1000000", decimals: 6, blockTime: "2026-11-03T04:00:00Z", source: "chain_client", ...o });

describe("v4 overview: received by chain", () => {
  it("sums exact bigint base units per network and local day, never floats", () => {
    const r = receivedByChain([
      f({ txHash: "0x1", amountBaseUnits: "900719925474099300" , decimals: 18, network: "ethereum" }), // beyond 2^53
      f({ txHash: "0x2", amountBaseUnits: "1", decimals: 18, network: "ethereum" }),
      f({ txHash: "0x3", amountBaseUnits: "2500000" }),
      f({ txHash: "0x4", amountBaseUnits: "125", blockTime: "2026-11-03T20:00:00Z" }), // 04:00 on the 4th in Singapore
    ], "2026-11", 480);
    expect(r.series.map((s) => s.network)).toEqual(["base", "ethereum"]);
    expect(r.series[1].total).toBe("0.900719925474099301");
    expect(r.series[0].byDay).toEqual({ "2026-11-03": "2.50", "2026-11-04": "0.000125" });
    expect(r.series[0].total).toBe("2.500125");
    expect(r.transfers).toBe(4);
    expect(r.days).toHaveLength(30);
  });
  it("keeps 6- and 18-decimal tokens on one network exact", () => {
    const r = receivedByChain([f({ txHash: "0x1", amountBaseUnits: "1000000", decimals: 6 }), f({ txHash: "0x2", amountBaseUnits: "1", decimals: 18 })], "2026-11", 0);
    expect(r.series[0].total).toBe("1.000000000000000001");
  });
  it("leaves out provider claims, other months and duplicate reads of one transfer", () => {
    const facts = [f({ source: "provider_export", txHash: "0x9" }), f({ blockTime: "2026-10-31T23:00:00Z", txHash: "0x8" }), f({ source: "recorded_fixture" }), f({ source: "chain_client", txHash: "0xAA" })];
    expect(chainFactsOnce(facts).map((x) => `${x.txHash} ${x.source}`)).toEqual(["0x8 chain_client", "0xAA chain_client"]); // the chain read wins over the fixture
    const r = receivedByChain(facts, "2026-11", 0);
    expect(r.transfers).toBe(1);
    expect(r.series[0].total).toBe("1.00");
  });
  it("orders chains as the mockup legend, unknown networks last", () => {
    const r = receivedByChain([f({ network: "zeta", txHash: "1" }), f({ network: "solana", txHash: "2" }), f({ network: "tron", txHash: "3" }), f({ network: "base", txHash: "4" })], "2026-11", 0);
    expect(r.series.map((s) => s.label)).toEqual(["Base", "Tron", "Solana", "zeta"]);
  });
  it("trims trailing zeros without rounding", () => {
    expect(trimUnits("12.500000")).toBe("12.50");
    expect(trimUnits("0.000125")).toBe("0.000125");
    expect(trimUnits("7")).toBe("7.00");
  });
});

describe("v4 overview: KPI strip", () => {
  const cockpit = {
    completeness: { matchedBySystem: 3, approvedByPerson: 1, open: 2, missingData: 1 },
    autoMatch: { matched: 3, n: 7, percent: "42.8%" },
    exceptionsByType: [
      { type: "under", label: "Underpaid", count: 2, valueMinor: "32400", valueUnknown: 0, owners: [], ids: [], orderIds: [] },
      { type: "unid", label: "Unidentified", count: 1, valueMinor: "0", valueUnknown: 1, owners: [], ids: [], orderIds: [] },
    ],
  };
  const kpis = overviewKpis({ cockpit, received: receivedByChain([f({})], "2026-11", 0), currency: "SGD", month: "2026-11", entityId: "ENT-SG-01", postingEnabled: false, formatMinor: (m) => `SGD ${(Number(m) / 100).toFixed(2)}` });
  it("states this period's facts, five cells, no trend", () => {
    expect(kpis.map((k) => k.label)).toEqual(["Received on chain", "Matched by the system", "Open exceptions", "Unreconciled invoices", "Xero"]);
    expect(kpis.map((k) => k.value)).toEqual(["1", "42.8%", "3", "3", "Preview only"]);
    expect(kpis[2].sub).toBe("SGD 324.00 to explain · 1 without a known value");
    expect(kpis[3].sub).toBe("2 open · 1 missing data");
    expect(kpis[1].href).toBe("/control/merchant/month-end?entity=ENT-SG-01&month=2026-11");
    expect(kpis.some((k) => /[▲▼↑↓%]\s*vs|previous/i.test(`${k.value} ${k.sub}`))).toBe(false);
  });
  it("B233: says the unreconciled invoices' invoiced value and the oldest one's age, as mockup 01", () => {
    const now = Date.parse("2026-11-30T12:00:00Z");
    const k = overviewKpis({ cockpit, received: receivedByChain([], "2026-11", 0), currency: "SGD", month: "2026-11", entityId: "E", postingEnabled: false, formatMinor: (m) => `SGD ${(Number(m) / 100).toFixed(2)}`,
      unreconciled: { invoices: [{ invoiceMinor: "6000000", issuedAt: "2026-11-21T09:00:00Z" }, { invoiceMinor: "190500", issuedAt: "2026-11-25T00:00:00Z" }, { invoiceMinor: null, issuedAt: "2026-11-28T00:00:00Z" }], nowMs: now } });
    expect(k[3].value).toBe("3");
    expect(k[3].sub).toBe("SGD 61905.00 invoiced · oldest 9 days · 1 without a known value");
  });
  it("B233: sums exact integers beyond 2^53, one day is singular, nothing open says so, never a negative age", () => {
    const now = Date.parse("2026-11-02T00:00:00Z");
    const u = unreconciledSummary([{ invoiceMinor: "9007199254740993", issuedAt: "2026-11-01T00:00:00Z" }, { invoiceMinor: "1", issuedAt: "2026-12-01T00:00:00Z" }], now);
    expect(u).toEqual({ count: 2, valueMinor: "9007199254740994", withoutValue: 0, oldestDays: 1 });
    expect(unreconciledWords(u, (m) => `USD ${m}`)).toBe("USD 9007199254740994 invoiced · oldest 1 day");
    expect(unreconciledSummary([{ invoiceMinor: "1", issuedAt: "2026-12-01T00:00:00Z" }], now).oldestDays).toBe(0);
    expect(unreconciledWords(unreconciledSummary([], now), (m) => m)).toBe("nothing left to reconcile");
    expect(unreconciledWords(unreconciledSummary([{ invoiceMinor: null, issuedAt: "2026-11-01T00:00:00Z" }], now), (m) => m)).toBe("no known value · oldest 1 day");
  });
  it("says posting is on only when it is", () => {
    const on = overviewKpis({ cockpit, received: receivedByChain([], "2026-11", 0), currency: "SGD", month: "2026-11", entityId: "E", postingEnabled: true, formatMinor: (m) => m });
    expect(on[4].value).toBe("Posting on");
    expect(on[0].sub).toBe("transfers on 0 chains · token amounts below");
  });
});


describe("v4 overview: connectors", () => {
  const cf = (o: Partial<{ network: string; block: number; source: string; blockTime: string; readAt: string | null; to: string | null }>) => ({ network: "ethereum", block: 100, source: "chain_client", blockTime: "2026-11-03T04:00:00Z", readAt: "2026-11-20T08:30:00.000Z", ...o });
  it("one row per chain with facts or wallets, then the provider and bank files", () => {
    const rows = connectorRows({
      facts: [cf({ block: 21_904_117 }), cf({ block: 21_900_000, blockTime: "2026-10-03T04:00:00Z", readAt: "2026-11-21T09:00:00.000Z" }), cf({ network: "tron", source: "recorded_fixture", block: 68_220_415 }), cf({ network: "base", source: "provider_export" })],
      walletNetworks: ["solana", "ethereum", "ethereum"], depth: { ethereum: 64, tron: 19 }, month: "2026-11", utcOffsetMinutes: 0,
      provider: { at: "2026-11-26T00:00:00.000Z" }, bank: null,
    });
    expect(rows.map((r) => r.key)).toEqual(["ethereum", "tron", "solana", "provider", "bank"]); // a provider claim alone is no connector
    const [eth, tron, sol, prov, bank] = rows;
    expect(eth).toMatchObject({ wallets: 2, lastBlock: "21,904,117", depth: "finalized checkpoint + 64 blocks", events: 1, status: "Read 2026-11-21 09:00 UTC", tone: "ok" });
    expect(tron).toMatchObject({ type: "Onchain · TRC-20 (TronGrid)", depth: "solidified block + 19 blocks", status: "Recorded data (not a live read)", tone: "neutral" });
    expect(sol).toMatchObject({ wallets: 1, lastBlock: "–", events: 0, status: "No transfers read yet", depth: "–" });
    expect(prov).toMatchObject({ lastBlock: "2026-11-26", events: null, status: "Newest 2026-11-26" });
    expect(bank).toMatchObject({ status: "No file yet", tone: "neutral" });
  });
  it("a sample company's chains are sample data, never a chain read; no listed wallet is a dash, not a zero", () => {
    const i = { facts: [cf({})], walletNetworks: ["solana"], depth: {}, month: "2026-11", utcOffsetMinutes: 0, provider: null, bank: null };
    expect(connectorRows({ ...i, fictional: true })[0]).toMatchObject({ key: "ethereum", wallets: null, status: "Sample data", tone: "neutral" });
    expect(connectorRows({ ...i, fictional: true }).map((r) => r.status).join(" ")).not.toMatch(/\bRead 2/);
    expect(connectorRows(i)[0]).toMatchObject({ wallets: null, status: "Read 2026-11-20 08:30 UTC", tone: "ok" }); // a real company is unchanged
    expect(connectorRows(i)[1]).toMatchObject({ key: "solana", wallets: 1 });
  });
  it("B203: a chain with no listed wallet counts the distinct deposit addresses its transfers arrived on", () => {
    const i = { depth: {}, month: "2026-11", utcOffsetMinutes: 0, provider: null, bank: null };
    const rows = connectorRows({ ...i, walletNetworks: ["base"], facts: [
      cf({ to: "0xd1" }), cf({ to: "0xd2" }), cf({ to: "0xd1" }), cf({}), // ethereum: two addresses, one fact without one
      cf({ network: "base", to: "0xb1" }), // base has a listed wallet: its count stays the wallet count
      cf({ network: "base", source: "provider_export", to: "0xb9" }),
    ] });
    expect(rows.find((r) => r.key === "ethereum")).toMatchObject({ wallets: null, deposits: 2 });
    expect(rows.find((r) => r.key === "base")).toMatchObject({ wallets: 1, deposits: null });
    expect(rows.filter((r) => r.key === "provider" || r.key === "bank").every((r) => r.deposits === null)).toBe(true);
    expect(connectorRows({ ...i, walletNetworks: [], facts: [cf({})] })[0].deposits).toBeNull(); // nothing known: still a dash
    expect([depositWords(1), depositWords(1234)]).toEqual(["1 deposit address", "1,234 deposit addresses"]);
  });
  it("B245: a custodian or exchange file gets its row once one is stored, with the newest upload and the month's movements", () => {
    const i = { facts: [], walletNetworks: [], depth: {}, month: "2026-11", utcOffsetMinutes: 480, provider: null, bank: null };
    expect(connectorRows(i).map((r) => r.key)).toEqual(["provider", "bank"]); // none stored: no row
    const offchain = [
      { kind: "custodian", occurredAt: "2026-11-10T02:00:00.000Z", importedAt: "2026-11-20T01:00:00.000Z" },
      { kind: "custodian", occurredAt: "2026-10-31T17:00:00.000Z", importedAt: "2026-11-25T03:00:00.000Z" }, // 1 Nov 01:00 at UTC+8
      { kind: "custodian", occurredAt: "2026-10-31T15:00:00.000Z", importedAt: "2026-11-02T03:00:00.000Z" }, // 31 Oct at UTC+8
    ];
    const rows = connectorRows({ ...i, offchain });
    expect(rows.map((r) => r.key)).toEqual(["custodian", "provider", "bank"]);
    expect(rows[0]).toMatchObject({ source: "Custodian file", type: "File · custodian movements", lastBlock: "2026-11-25", events: 2, status: "Newest upload 2026-11-25", tone: "ok", wallets: null, deposits: null, lag: "–", depth: "–" });
    const both = connectorRows({ ...i, offchain: [...offchain, { kind: "exchange", occurredAt: "2026-11-03T00:00:00.000Z", importedAt: "2026-11-04T00:00:00.000Z" }] });
    expect(both.map((r) => r.key)).toEqual(["custodian", "exchange", "provider", "bank"]);
    expect(both[1]).toMatchObject({ source: "Exchange file", events: 1 });
    expect(connectorRows({ ...i, offchain, fictional: true })[0]).toMatchObject({ status: "Sample data", tone: "neutral" });
  });
  it("never says synced", () => {
    const rows = connectorRows({ facts: [cf({})], walletNetworks: [], depth: {}, month: "2026-11", utcOffsetMinutes: 0, provider: null, bank: null });
    expect(rows.some((r) => /synced/i.test(r.status))).toBe(false);
  });
});

describe("B232 (mockup 01): the thin bar under Matched", () => {
  it("draws the month's invoices in order: system, person, missing data, open, adding up to exactly 100%", async () => {
    const { matchedBar, matchedBarWords } = await import("@/lib/clearline/merchant/overview");
    const b = matchedBar({ matchedBySystem: 1184, approvedByPerson: 50, missingData: 20, open: 27 });
    expect(b.map((x) => x.key)).toEqual(["system", "person", "missing", "open"]);
    expect(b[0].basisPoints).toBe(9242); // 1184 / 1281 = 92.42%, floored
    expect(b.reduce((a, x) => a + x.basisPoints, 0)).toBe(10000);
    expect(matchedBarWords(b)).toBe("1,184 matched by the system · 50 approved by a person · 20 missing data · 27 open");
  });
  it("leaves out empty segments; the last one shown takes the rounding remainder", async () => {
    const { matchedBar } = await import("@/lib/clearline/merchant/overview");
    const b = matchedBar({ matchedBySystem: 1, approvedByPerson: 0, missingData: 0, open: 2 });
    expect(b.map((x) => [x.key, x.basisPoints])).toEqual([["system", 3333], ["open", 6667]]);
  });
  it("no invoices: no bar at all, never a 0% bar or a division by zero", async () => {
    const { matchedBar } = await import("@/lib/clearline/merchant/overview");
    expect(matchedBar({ matchedBySystem: 0, approvedByPerson: 0, missingData: 0, open: 0 })).toEqual([]);
  });
});
