/**
 * A time budget for one run's chain reads, so a live reconciliation always finishes inside the serverless function
 * limit (the reconcile route's maxDuration) instead of timing out with nothing stored.
 *
 * - Every read (an address listing or a transaction) has a deadline (`callMs`, never past what the run has left).
 * - The run's chain reads together get `totalMs`. Once it is used, every read still to do is not attempted.
 * - Either way the read is "unavailable" with the reason CHAIN_RETRIED_NEXT_RUN: its orders show "chain data
 *   unavailable" (never matched, never "nothing arrived"), nothing non-final is cached, and the next run reads it again.
 * - A read cut off at its deadline is cancelled: its later HTTP requests fail at once (cancellableTransport), so an
 *   abandoned eth_getLogs loop cannot keep spending the run's time or the provider's rate limit.
 * Unavailable is never a contradiction: no stored final fact is reverted or reported as a reorg because of it.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { NetworkId } from "../types";
import type { HttpTransport } from "./transport";
import { TransportError } from "./transport";
import type { VerifyChainClient } from "./recording";
import { type FreezeResult, freezeFunctionFor, FREEZE_WORDS } from "./freeze";

export const CHAIN_RETRIED_NEXT_RUN = "chain unavailable — retried next run";

export interface ChainBudget {
  /** All chain reads of one run together. */
  totalMs: number;
  /** One read (an address listing with its requests, or one transaction). */
  callMs: number;
}
/**
 * [ASSUMPTION] Sized for the reconcile route's maxDuration of 60 s (Vercel Hobby): 30 s of chain reads, each read at
 * most 8 s, leaves the database load, the engine and the writes well over 20 s.
 */
export const DEFAULT_CHAIN_BUDGET: ChainBudget = { totalMs: 30_000, callMs: 8_000 };
/** One HTTP request of a live reader [ASSUMPTION: 5 s; was 15 s, which a single read could spend five times over]. */
export const LIVE_REQUEST_TIMEOUT_MS = 5_000;

export interface BudgetClock { now(): number; after(ms: number): { done: Promise<void>; cancel(): void } }
export const systemBudgetClock: BudgetClock = {
  now: () => Date.now(),
  after: (ms) => { let id: ReturnType<typeof setTimeout> | undefined; const done = new Promise<void>((r) => { id = setTimeout(r, ms); }); return { done, cancel: () => clearTimeout(id) }; },
};

const LATE: unique symbol = Symbol("late");
const scope = new AsyncLocalStorage<{ cancelled: boolean }>();

/** A transport whose requests fail at once inside a read that was cut off at its deadline. */
export function cancellableTransport(inner: HttpTransport): HttpTransport {
  return async (req) => {
    if (scope.getStore()?.cancelled) throw new TransportError("timeout", "the read was stopped: its time was used up");
    return inner(req);
  };
}

export interface BudgetStats { reads: number; timedOut: number; notAttempted: number; usedMs: number }

type Outcome = { status: string; reason?: string; evidence: unknown[] };

/** Wraps a chain client with the run's time budget. Never throws: a failed or late read is unavailable. */
export class BudgetedChainClient implements VerifyChainClient {
  readonly mode: VerifyChainClient["mode"];
  readonly stats: BudgetStats = { reads: 0, timedOut: 0, notAttempted: 0, usedMs: 0 };
  private readonly started: number;
  constructor(private readonly inner: VerifyChainClient, readonly budget: ChainBudget = DEFAULT_CHAIN_BUDGET, private readonly clock: BudgetClock = systemBudgetClock) {
    this.mode = inner.mode;
    this.started = clock.now();
  }
  incoming(network: NetworkId, address: string, fromMs: number, toMs: number) { return this.guard(() => this.inner.incoming(network, address, fromMs, toMs)); }
  transfer(network: NetworkId, txHash: string) { return this.guard(() => this.inner.transfer(network, txHash)); }
  /**
   * v3 Step 2: an issuer freeze check shares the run's budget. A late, failed or not-attempted check is "unknown"
   * (never "not frozen"), which holds the payment for review.
   */
  async issuerFreeze(network: NetworkId, tokenContract: string, address: string): Promise<FreezeResult | undefined> {
    const inner = this.inner.issuerFreeze?.bind(this.inner);
    const f = freezeFunctionFor(network, tokenContract);
    if (!inner || !f) return undefined;
    let got: FreezeResult | undefined;
    const out = await this.guard(async () => { got = await inner(network, tokenContract, address); return { status: "ok", evidence: [] as unknown[] } as { status: string; reason?: string; evidence: unknown[] }; });
    if (out.status === "ok") return got;
    return { network: f.network, contract: f.contract, symbol: f.symbol, address, status: "unknown", reason: `${FREEZE_WORDS.unknown}: ${out.reason ?? CHAIN_RETRIED_NEXT_RUN}`, evidence: [] };
  }

  private async guard<T extends Outcome>(read: () => Promise<T>): Promise<T> {
    const left = this.budget.totalMs - (this.clock.now() - this.started);
    if (left <= 0) {
      this.stats.notAttempted++;
      return { status: "unavailable", reason: `${CHAIN_RETRIED_NEXT_RUN} (this run's ${Math.round(this.budget.totalMs / 1000)} s of chain reads were used up)`, evidence: [] } as unknown as T;
    }
    const ms = Math.min(this.budget.callMs, left);
    this.stats.reads++;
    const store = { cancelled: false };
    const timer = this.clock.after(ms);
    const t0 = this.clock.now();
    try {
      const pending = scope.run(store, read);
      pending.catch(() => undefined); // a read abandoned at its deadline may still fail later: never an unhandled rejection
      const out: T | typeof LATE = await Promise.race([pending, timer.done.then((): typeof LATE => LATE)]);
      if (out === LATE) {
        store.cancelled = true;
        this.stats.timedOut++;
        return { status: "unavailable", reason: `${CHAIN_RETRIED_NEXT_RUN} (the read took longer than ${Math.round(ms / 1000)} s)`, evidence: [] } as unknown as T;
      }
      return out;
    } catch {
      return { status: "unavailable", reason: `${CHAIN_RETRIED_NEXT_RUN} (the read failed)`, evidence: [] } as unknown as T;
    } finally {
      timer.cancel();
      this.stats.usedMs += this.clock.now() - t0;
    }
  }
}
