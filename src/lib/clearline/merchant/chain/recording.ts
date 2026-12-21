/**
 * The recorded chain client for the verify step (tests, CI and the synthetic e2e flow): it serves a recording in the
 * rc6 `RecordedChainClient` format through the same `incoming()` / `transfer()` outcomes the live readers return,
 * so the verify path that stores chain facts is exercised end to end. No network. Evidence names the source
 * "recording" and the host "recorded-fixture", so a recorded fact is never mistaken for a live read.
 *
 * Finality comes from the recording: confirmations ≥ the network's confirmationsRequired. Reads can be made to fail
 * (`unavailable`) per address or transaction, to exercise "chain data unavailable".
 */
import type { z } from "zod";
import { NETWORKS, normAddress } from "../config";
import type { ChainTransfer, NetworkConfig, NetworkId, TokenConfig } from "../types";
import { RecordedTransfer } from "../adapters/chain";
import { type FreezeResult, freezeFunctionFor } from "./freeze";
import { CHAIN_TOKENS, type ChainNetwork, type ChainTransferFact, type Evidence, type IncomingOutcome, type NonMatchingTokenFact, type TransferOutcome } from "./model";

/** What the verify step needs from a chain client (RealChainClient and RecordingChainClient both provide it). */
export interface VerifyChainClient {
  readonly mode: "live" | "recorded" | "none";
  incoming(network: NetworkId, address: string, fromMs: number, toMs: number): Promise<IncomingOutcome>;
  transfer(network: NetworkId, txHash: string): Promise<TransferOutcome>;
  /** v3: the token issuer's freeze flag for an address. Optional; undefined = this client does not check freezes. */
  issuerFreeze?(network: NetworkId, tokenContract: string, address: string): Promise<FreezeResult | undefined>;
}

export interface RecordedFreeze { network: NetworkId; tokenContract: string; address: string; status: "frozen" | "not_frozen" | "unknown" }

export interface UnavailableRead { network: NetworkId; address?: string; txHash?: string; reason: string }
export interface RecordingOptions {
  /** The instant of every read (evidence fetchedAt). Injected: the client reads no clock. */
  now: string;
  unavailable?: readonly UnavailableRead[];
  networks?: readonly NetworkConfig[];
  tokens?: readonly TokenConfig[];
  /**
   * Ledger-grade: a recorded checkpoint per network (Ethereum's finalized block, TRON's solidified block). With one,
   * a transfer on that network is final only at or below it (and at the depth), and records the checkpoint rule;
   * without one, finality is the depth only (rc7 behaviour) and records "depth".
   */
  checkpoints?: Partial<Record<NetworkId, number>>;
  /** Ledger-grade: the evidence host this recording reports (default "recorded-fixture"); lets a test stand two recorded sources side by side. */
  host?: string;
  /** v3: recorded issuer freeze answers. Absent = the recording does not check freezes; present = unlisted addresses read as not frozen. */
  freezes?: readonly RecordedFreeze[];
}

export const RECORDING_HOST = "recorded-fixture";
type Rec = z.infer<typeof RecordedTransfer>;
const txKey = (network: string, hash: string) => `${network}|${hash.toLowerCase().replace(/^0x/, "")}`;

export class RecordingChainClient implements VerifyChainClient {
  readonly mode = "recorded" as const;
  private readonly transfers: Rec[];
  /** rc7 phase 3b: the recording indexed by receiving address and by transaction (same lists, same order as a scan). */
  private readonly byTo = new Map<string, Rec[]>();
  private readonly byTx = new Map<string, Rec[]>();
  constructor(recording: unknown, private readonly o: RecordingOptions) {
    const rec = recording as { label?: unknown; transfers?: unknown };
    if (!rec || rec.label !== "Test mode · illustrative data" || !Array.isArray(rec.transfers)) throw new Error("not a chain recording (Test mode · illustrative data)");
    this.transfers = rec.transfers.map((x) => RecordedTransfer.parse(x));
    const add = (m: Map<string, Rec[]>, k: string, t: Rec) => { const l = m.get(k); if (l) l.push(t); else m.set(k, [t]); };
    for (const t of this.transfers) { add(this.byTo, `${t.network}|${normAddress(t.network, t.to)}`, t); add(this.byTx, `${t.network}|${txKey(t.network, t.txHash)}`, t); }
    if (!Number.isFinite(Date.parse(o.now))) throw new Error("RecordingChainClient: `now` is not an instant");
  }

  private down(network: NetworkId, target: { address?: string; txHash?: string }): UnavailableRead | undefined {
    return (this.o.unavailable ?? []).find((u) => u.network === network
      && ((target.address !== undefined && u.address !== undefined && normAddress(network, u.address) === normAddress(network, target.address))
        || (target.txHash !== undefined && u.txHash !== undefined && txKey(network, u.txHash) === txKey(network, target.txHash))));
  }

  private evidence(method: string, t?: Rec): Evidence {
    return { source: "recording", host: this.o.host ?? RECORDING_HOST, method, fetchedAt: new Date(Date.parse(this.o.now)).toISOString(),
      ...(t ? { blockNumber: BigInt(t.block), confirmationsAtFetch: BigInt(t.confirmations) } : {}) };
  }

  /** Configured tokens become transfer facts; any other contract is a look-alike fact (never a payment). */
  private split(list: Rec[], method: string): { transfers: ChainTransferFact[]; nonMatching: NonMatchingTokenFact[] } {
    const tokens = this.o.tokens ?? CHAIN_TOKENS;
    const networks = this.o.networks ?? NETWORKS;
    const transfers: ChainTransferFact[] = [];
    const nonMatching: NonMatchingTokenFact[] = [];
    for (const t of list) {
      const ev = [this.evidence(method, t)];
      const token = tokens.find((k) => k.network === t.network && normAddress(t.network, k.contract) === normAddress(t.network, t.tokenContract));
      // only networks switched on for this recording (by default TRON and Ethereum) give payments
      const net = networks.find((n) => n.network === t.network && n.enabled);
      const network = (net?.network ?? "ethereum") as ChainNetwork;
      if (!token || token.decimals !== t.decimals || !net) {
        nonMatching.push({
          network, txHash: t.txHash, logIndex: t.logIndex, contract: t.tokenContract, from: t.from, to: t.to, rawAmount: BigInt(t.amountBaseUnits),
          ...(t.claimedSymbol ? { claimedSymbol: t.claimedSymbol } : {}), claimedDecimals: t.decimals,
          reason: "Transfer from a contract that is not a configured token (look-alike); a fact, never a payment", evidence: ev,
        });
        continue;
      }
      transfers.push({
        network, txHash: t.txHash, logIndex: t.logIndex, tokenContract: token.contract, symbol: token.symbol, from: t.from, to: t.to,
        amountBaseUnits: BigInt(t.amountBaseUnits), decimals: t.decimals, blockNumber: BigInt(t.block), timestamp: new Date(Date.parse(t.timestamp)).toISOString(),
        confirmations: BigInt(t.confirmations), evidence: ev, ...this.finality(t, net.confirmationsRequired),
        ...(t.priorHops ? { priorHops: t.priorHops.map((h) => ({ ...h })) } : {}),
      });
    }
    return { transfers, nonMatching };
  }

  /** Depth, and the recorded checkpoint when the recording has one for the network (see `checkpoints`). */
  private finality(t: Rec, required: number): Pick<ChainTransferFact, "finalised" | "finalityRule"> {
    const deep = t.confirmations >= required;
    const cp = this.o.checkpoints?.[t.network];
    if (cp === undefined) return deep ? { finalised: true, finalityRule: "depth" } : { finalised: false };
    const final = deep && t.block <= cp;
    return final ? { finalised: true, finalityRule: t.network === "tron" ? "solidified" : t.network === "ethereum" ? "finalized_checkpoint" : "depth" } : { finalised: false };
  }

  async incoming(network: NetworkId, address: string, fromMs: number, toMs: number): Promise<IncomingOutcome> {
    const d = this.down(network, { address });
    if (d) return { status: "unavailable", reason: d.reason, evidence: [this.evidence("recording/incoming")] };
    const want = normAddress(network, address);
    const list = (this.byTo.get(`${network}|${want}`) ?? []).filter((t) => Date.parse(t.timestamp) >= fromMs && Date.parse(t.timestamp) <= toMs);
    return { status: "ok", ...this.split(list, "recording/incoming"), unresolved: [], evidence: [this.evidence("recording/incoming")] };
  }

  async issuerFreeze(network: NetworkId, tokenContract: string, address: string): Promise<FreezeResult | undefined> {
    const f = freezeFunctionFor(network, tokenContract);
    if (!this.o.freezes || !f) return undefined;
    const hit = this.o.freezes.find((x) => x.network === network && normAddress(network, x.tokenContract) === normAddress(network, tokenContract) && normAddress(network, x.address) === normAddress(network, address));
    const status = hit?.status ?? "not_frozen";
    return { network: f.network, contract: tokenContract, symbol: f.symbol, address, status,
      reason: status === "unknown" ? "recorded: the freeze read failed" : `recorded: ${status.replace("_", " ")}`, evidence: [this.evidence(`${f.fn}(address)`)] };
  }

  async transfer(network: NetworkId, txHash: string): Promise<TransferOutcome> {
    const d = this.down(network, { txHash });
    if (d) return { status: "unavailable", reason: d.reason, evidence: [this.evidence("recording/transaction")] };
    const list = this.byTx.get(`${network}|${txKey(network, txHash)}`) ?? [];
    if (!list.length) return { status: "not_found", reason: "the recording has no such transaction", evidence: [this.evidence("recording/transaction")] };
    return { status: "ok", ...this.split(list, "recording/transaction"), evidence: [this.evidence("recording/transaction", list[0])] };
  }
}

/** The client used when nothing is configured: every read is unavailable (never "nothing arrived"). */
export class NoChainClient implements VerifyChainClient {
  readonly mode = "none" as const;
  constructor(private readonly reason = "No chain client is configured: set CLEARLINE_CHAIN_LIVE=1 with read keys, or CLEARLINE_CHAIN_RECORDING for recorded data.") {}
  async incoming(): Promise<IncomingOutcome> { return { status: "unavailable", reason: this.reason, evidence: [] }; }
  async transfer(): Promise<TransferOutcome> { return { status: "unavailable", reason: this.reason, evidence: [] }; }
}

/** A recording (rc6 RecordedChainClient format) from chain transfers, e.g. a synthetic world's. */
export function recordingOf(transfers: readonly ChainTransfer[]): { label: "Test mode · illustrative data"; transfers: Record<string, unknown>[] } {
  return {
    label: "Test mode · illustrative data",
    transfers: transfers.map((t) => ({
      network: t.network, txHash: t.txHash, logIndex: t.logIndex, tokenContract: t.tokenContract, ...(t.claimedSymbol ? { claimedSymbol: t.claimedSymbol } : {}),
      from: t.from, to: t.to, amountBaseUnits: t.amountBaseUnits.toString(), decimals: t.decimals, block: t.block, timestamp: t.timestamp, confirmations: t.confirmations,
      ...(t.priorHops?.length ? { priorHops: t.priorHops.map((h) => ({ from: h.from, to: h.to, txHash: h.txHash })) } : {}),
    })),
  };
}
