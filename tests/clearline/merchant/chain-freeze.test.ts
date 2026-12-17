/** Issuer freeze check over a fake transport (fictional addresses). No network. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { bytesToHex } from "@noble/hashes/utils";
import { keccak_256 } from "@noble/hashes/sha3";
import { describe, expect, it } from "vitest";
import { USDC_ETHEREUM, USDT_ETHEREUM, USDT_TRON } from "@/lib/clearline/merchant/config";
import {
  FREEZE_FUNCTIONS, FreezeReader, type HttpRequest, type HttpResponse, MemoryChainFactCache, decodeBool, ethFreezeCall, fakeRuntime,
  freezeFunctionFor, tronFreezeCall,
} from "@/lib/clearline/merchant/chain";
import { guardRealFetch } from "./chain-helpers";

guardRealFetch();

const sel = (sig: string) => `0x${bytesToHex(keccak_256(new TextEncoder().encode(sig))).slice(0, 8)}`;
const WORD1 = "0".repeat(63) + "1", WORD0 = "0".repeat(64);
const ETH_ADDR = "0x" + "ab".repeat(20);
const TRON_ADDR = USDT_TRON; // any valid mainnet base58check address works as input

function reader(answer: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>, o: { rpc?: boolean } = { rpc: true }) {
  const calls: HttpRequest[] = [];
  const transport = async (req: HttpRequest) => { calls.push(req); return answer(req); };
  const r = new FreezeReader({
    transport, runtime: fakeRuntime({ startMs: Date.UTC(2026, 0, 15, 10), seed: 3 }), cache: new MemoryChainFactCache(),
    retry: { maxAttempts: 1 }, ...(o.rpc ? { rpcUrl: "https://rpc.example.invalid/" } : {}), tronApiKey: "test-placeholder-key",
  });
  return { r, calls };
}
const json = (body: unknown, status = 200): HttpResponse => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("freeze functions", () => {
  it("selectors match keccak256 of the signatures", () => {
    for (const f of FREEZE_FUNCTIONS) expect(f.selector, `${f.network} ${f.symbol}`).toBe(sel(`${f.fn}(address)`));
  });
  it("covers exactly USDT and USDC on Ethereum and USDT on Tron, and nothing off the allowlist", () => {
    expect(FREEZE_FUNCTIONS.map((f) => `${f.network}:${f.symbol}`).sort()).toEqual(["ethereum:USDC", "ethereum:USDT", "tron:USDT"]);
    expect(freezeFunctionFor("ethereum", USDT_ETHEREUM.toLowerCase())?.fn).toBe("isBlackListed");
    expect(freezeFunctionFor("ethereum", USDC_ETHEREUM)?.fn).toBe("isBlacklisted");
    expect(freezeFunctionFor("ethereum", "0x" + "11".repeat(20))).toBeUndefined();
    expect(freezeFunctionFor("polygon", USDT_ETHEREUM)).toBeUndefined();
  });
  it("decodes only an exact 32-byte 0 or 1", () => {
    expect(decodeBool("0x" + WORD1)).toBe(true);
    expect(decodeBool(WORD0)).toBe(false);
    expect(decodeBool("0x" + "0".repeat(62) + "02")).toBeUndefined();
    expect(decodeBool("0x")).toBeUndefined();
    expect(decodeBool(null)).toBeUndefined();
  });
  it("builds only the freeze call, for allowlisted contracts and valid addresses", () => {
    const body = JSON.parse(ethFreezeCall(USDT_ETHEREUM, ETH_ADDR)!);
    expect(body).toMatchObject({ method: "eth_call", params: [{ to: USDT_ETHEREUM.toLowerCase(), data: "0xe47d6060" + "0".repeat(24) + "ab".repeat(20) }, "latest"] });
    expect(ethFreezeCall("0x" + "11".repeat(20), ETH_ADDR)).toBeUndefined();
    expect(ethFreezeCall(USDT_ETHEREUM, "0xnot")).toBeUndefined();
    expect(JSON.parse(tronFreezeCall(USDT_TRON, TRON_ADDR)!)).toMatchObject({ contract_address: USDT_TRON, function_selector: "isBlackListed(address)" });
    expect(tronFreezeCall(USDT_TRON, "Tnot-an-address")).toBeUndefined();
  });
});

describe("FreezeReader", () => {
  it("Ethereum USDT: frozen and not frozen", async () => {
    const { r, calls } = reader(() => json({ jsonrpc: "2.0", id: 1, result: "0x" + WORD1 }));
    const res = await r.check("ethereum", USDT_ETHEREUM, ETH_ADDR);
    expect(res).toMatchObject({ status: "frozen", symbol: "USDT" });
    expect(res.evidence[0]).toMatchObject({ source: "ethereum-rpc", host: "rpc.example.invalid", method: "eth_call" });
    expect(JSON.parse(calls[0].body!).method).toBe("eth_call");
    const { r: r2 } = reader(() => json({ jsonrpc: "2.0", id: 1, result: "0x" + WORD0 }));
    expect((await r2.check("ethereum", USDC_ETHEREUM, ETH_ADDR)).status).toBe("not_frozen");
  });

  it("Tron USDT: frozen via a constant call", async () => {
    const { r, calls } = reader(() => json({ result: { result: true }, constant_result: [WORD1] }));
    expect((await r.check("tron", USDT_TRON, TRON_ADDR)).status).toBe("frozen");
    expect(calls[0].url).toBe("https://api.trongrid.io/wallet/triggerconstantcontract");
    expect(calls[0].headers["TRON-PRO-API-KEY"]).toBe("test-placeholder-key");
  });

  it("never reads a failure as not frozen", async () => {
    const cases: [string, () => HttpResponse | Promise<HttpResponse>][] = [
      ["HTTP 500", () => json({}, 500)],
      ["JSON-RPC error", () => json({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "execution reverted" } })],
      ["empty result", () => json({ jsonrpc: "2.0", id: 1, result: "0x" })],
      ["not JSON", () => ({ status: 200, headers: {}, body: "<html>" })],
      ["transport throws", () => { throw new Error("socket hang up"); }],
    ];
    for (const [name, answer] of cases) {
      const { r } = reader(answer);
      expect((await r.check("ethereum", USDT_ETHEREUM, ETH_ADDR)).status, name).toBe("unknown");
    }
    const { r } = reader(() => json({ result: { result: false, message: "x" }, constant_result: [WORD0] }));
    expect((await r.check("tron", USDT_TRON, TRON_ADDR)).status).toBe("unknown");
  });

  it("is unknown, with no request, for an uncovered token, a bad address or no RPC", async () => {
    const { r, calls } = reader(() => json({ result: "0x" + WORD0 }));
    expect((await r.check("ethereum", "0x" + "11".repeat(20), ETH_ADDR)).status).toBe("unknown");
    expect((await r.check("ethereum", USDT_ETHEREUM, "0xnot")).status).toBe("unknown");
    expect((await r.check("solana", USDT_ETHEREUM, ETH_ADDR)).status).toBe("unknown");
    expect(calls).toHaveLength(0);
    const { r: noRpc, calls: c2 } = reader(() => json({}), { rpc: false });
    expect((await noRpc.check("ethereum", USDT_ETHEREUM, ETH_ADDR)).reason).toMatch(/No Ethereum RPC/);
    expect(c2).toHaveLength(0);
  });

  it("source has no signing, sending or broadcast call", () => {
    const src = readFileSync(path.resolve(__dirname, "../../../src/lib/clearline/merchant/chain/freeze.ts"), "utf8").replace(/^\s*(\*|\/\/).*$/gm, "");
    expect(src).not.toMatch(/eth_send|eth_sign|personal_sign|broadcasttransaction|triggersmartcontract|createtransaction|privateKey|signTransaction/i);
    expect(src.match(/method: "eth_call"|"eth_call"/g)?.length).toBeGreaterThan(0);
  });
});
