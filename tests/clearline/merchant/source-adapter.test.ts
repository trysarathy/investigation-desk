/** v3 SourceAdapter over the existing adapters: discover, fetch(period), normalise. Fictional data, no network. */
import { describe, expect, it } from "vitest";
import { parseMt940 } from "@/lib/clearline/ingest";
import { TEST_MODE_LABEL } from "@/lib/clearline/merchant";
import { RecordedChainClient, bankAdapter, chainAdapter, chainRecording, fileAdapter, fxFeed, readFxRates, readPeriod, type ChainClient } from "@/lib/clearline/merchant/adapters";
import { case1 } from "@/lib/clearline/merchant/fixtures/case1";

const enc = (s: string) => new TextEncoder().encode(s);

/** Two statements in one SWIFT envelope each; every value is fictional. */
const TWO_STATEMENTS = [
  "{1:F01FICTXX00AXXX0000000000}{2:I940FICTXX00XXXXN}{4:",
  ":20:STMT-0001",
  ":25:XX00FICT0000000001",
  ":28C:00001/001",
  ":60F:C261031SGD1000,00",
  ":61:2611021102C1250,50NTRFINV-1001//FICTREF0001",
  "PAYOUT FROM FICTIONAL EXCHANGE",
  ":86:Settlement for order INV-1001",
  "Fictional Payer Pte",
  ":61:2611031103D100,NCHGNONREF//FICTREF0002",
  ":86:Monthly account fee",
  ":61:261104C0,75NMSCNONREF",
  ":62F:C261104SGD2151,25",
  ":64:C261104SGD2151,25",
  "-}",
  "{1:F01FICTXX00AXXX0000000000}{2:I940FICTXX00XXXXN}{4:",
  ":20:STMT-0002",
  ":25:FICTBANK/0000000002",
  ":28C:00002/001",
  ":60M:D261231USD50,00",
  ":61:2612311231RD20,00NTRFREVERSAL-7//FICTREF0003",
  ":61:2701020102RC5,00NTRFREVERSAL-8",
  ":61:2701020102C5,00NTRFREVERSAL-8",
  ":62M:D270102USD30,00",
  "-}",
].join("\r\n");

const input = case1();
const recording = chainRecording(input);
const targets = [...new Map(recording.transfers.map((t) => [`${t.network}|${t.to}`, { network: t.network, address: t.to }])).values()];
const wide = { from: "2000-01-01T00:00:00.000Z", to: "2100-01-01T00:00:00.000Z" };

describe("chainAdapter", () => {
  it("discovers one source per deposit address and reads every recorded transfer for a wide period", async () => {
    const a = chainAdapter(new RecordedChainClient(recording), targets);
    expect((await a.discover()).map((d) => d.id)).toEqual(targets.map((t) => `${t.network}:${t.address}`));
    const r = await readPeriod(a, wide);
    expect(r.errors).toEqual([]);
    expect(r.accepted.length).toBe(recording.transfers.length);
    expect(r.label).toBe(TEST_MODE_LABEL);
  });

  it("leaves out transfers at or after the period's end (not an error)", async () => {
    const times = recording.transfers.map((t) => t.timestamp).sort();
    const r = await readPeriod(chainAdapter(new RecordedChainClient(recording), targets), { from: wide.from, to: times[0] });
    expect(r.accepted).toEqual([]);
    expect(r.errors).toEqual([]);
  });

  it("a failing address is reported and the others continue", async () => {
    const recorded = new RecordedChainClient(recording);
    const client: ChainClient = { mode: "recorded", confirmations: (n, h) => recorded.confirmations(n, h),
      transfersTo: async (n, addr, since) => { if (addr === targets[0].address) throw new Error("timed out"); return recorded.transfersTo(n, addr, since); } };
    const r = await readPeriod(chainAdapter(client, targets), wide);
    expect(r.errors.filter((e) => e.code === "source_failed")).toHaveLength(1);
    expect(r.sources.filter((s) => s.ok)).toHaveLength(targets.length - 1);
  });

  it("refuses a period whose start is not before its end", async () => {
    await expect(readPeriod(chainAdapter(new RecordedChainClient(recording), targets), { from: wide.to, to: wide.from })).rejects.toThrow(RangeError);
  });
});

describe("bankAdapter", () => {
  const file = (id: string, text: string) => ({ id, label: id, read: () => enc(text) });

  it("reads statements through the shared contract, de-duplicating identical lines across files", async () => {
    const one = await readPeriod(bankAdapter([file("a.sta", TWO_STATEMENTS)], parseMt940), wide);
    expect(one.accepted.length).toBe(parseMt940(enc(TWO_STATEMENTS)).lines.length);
    const twice = await readPeriod(bankAdapter([file("a.sta", TWO_STATEMENTS), file("b.sta", TWO_STATEMENTS)], parseMt940), wide);
    expect(twice.accepted.length).toBe(one.accepted.length);
    expect(twice.duplicates.length).toBe(one.accepted.length);
    expect([...twice.accepted.map((l) => l.lineId)]).toEqual([...twice.accepted.map((l) => l.lineId)].sort());
  });

  it("an unreadable file is reported and the other files continue", async () => {
    const r = await readPeriod(bankAdapter([file("bad.sta", "not a statement"), file("a.sta", TWO_STATEMENTS)], parseMt940), wide);
    expect(r.errors.map((e) => [e.source, e.code])).toEqual([["bad.sta", "malformed"]]);
    expect(r.accepted.length).toBeGreaterThan(0);
  });

  it("keeps only lines whose value date is in the period", async () => {
    const r = await readPeriod(bankAdapter([file("a.sta", TWO_STATEMENTS)], parseMt940), { from: "2026-11-02T00:00:00Z", to: "2026-11-03T00:00:00Z" });
    const all = parseMt940(enc(TWO_STATEMENTS)).lines;
    expect(r.accepted.length).toBe(all.filter((l) => l.valueDate === "2026-11-02").length);
    expect(r.accepted.length).toBeGreaterThan(0);
    expect(r.accepted.length).toBeLessThan(all.length);
  });
});

describe("fileAdapter", () => {
  it("wraps an existing reader (FX) unchanged", async () => {
    const feed = fxFeed(input);
    const a = fileAdapter("fx", [{ id: "fx.json", label: "FX rates", read: () => feed }], readFxRates);
    expect(await a.discover()).toEqual([{ id: "fx.json", kind: "fx", label: "FX rates" }]);
    const viaAdapter = await readPeriod(a, wide);
    const direct = await readFxRates([{ id: "fx.json", read: () => feed }]);
    expect(viaAdapter).toEqual(direct);
  });
});
