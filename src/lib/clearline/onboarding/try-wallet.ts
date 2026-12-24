/**
 * v4 M4 "Try with a real wallet": what one public address received, read from the chain and normalized. Types, the
 * view and its CSV; no I/O, no env, no chain client, so the page can import it. Amounts are exact token units (bigint
 * to decimal text, never a float) and no dollar value is assumed for a token (B60).
 */
import { formatUnits } from "@/lib/chain/abi";
import { NETWORKS } from "../merchant/config";
import type { ChainTransferFact, IncomingOutcome } from "../merchant/chain/model";
import { trimUnits } from "../merchant/overview";

/** A 90-day read needs about 325 log requests on Ethereum, more than a minute at the free-tier rate, so it is not offered. */
export const TRY_DAYS = [1, 7, 30] as const;
export type TryDays = (typeof TRY_DAYS)[number];
export const isTryDays = (n: unknown): n is TryDays => (TRY_DAYS as readonly unknown[]).includes(n);
/** The newest transfers sent to the page. Totals always cover every transfer read, and the page says when rows are left out. */
export const TRY_MAX_ROWS = 500;

export interface TryTransfer {
  network: string; txHash: string; logIndex: number; time: string; from: string; to: string;
  symbol: string; contract: string; amount: string; amountBaseUnits: string; block: string; confirmations: string; final: boolean;
}
export interface TryNetwork { network: string; name: string; ok: boolean; transfers: number; message: string | null }
export interface TryTotal { network: string; symbol: string; amount: string; transfers: number }
export interface TryWalletResult {
  address: string; days: TryDays; from: string; to: string;
  networks: TryNetwork[]; /** Networks this kind of address also exists on, that are not read on this deployment. */ notRead: string[];
  transfers: TryTransfer[]; total: number; totals: TryTotal[]; notFinal: number;
  /** Tokens whose contract is not the issuer's: never shown as USDC or USDT, only counted. */ lookalikes: number;
  /** Transactions that could not be confirmed in this read (left out, never guessed). */ unresolved: number;
}

/** v4 M7 (B183): what a Solana address gets while this deployment cannot read Solana. */
export const TRY_NO_SOLANA = "Reading Solana wallets is not switched on here yet. Paste an Ethereum (0x…) or Tron (T…) address.";
/** The address box's placeholder: Solana is named only while it is read. */
export const tryPlaceholder = (solana: boolean): string => (solana ? "0x…, T… or a Solana address" : "0x… or T…");

export const chainName = (n: string): string => NETWORKS.find((x) => x.network === n)?.name ?? n;

/** Why a network could not be read, without the provider's own words (they can name hosts and settings). */
export function unreadableMessage(network: string, reason: string): string {
  const name = chainName(network);
  return /narrow the window|needed more than|took longer than|timed out after|were used up/.test(reason)
    ? `${name}: this period could not be read within a minute, so nothing is counted for it. Choose a shorter period.`
    : `${name} could not be read just now. Nothing is counted for it; try again in a minute.`;
}

const row = (t: ChainTransferFact): TryTransfer => ({
  network: t.network, txHash: t.txHash, logIndex: t.logIndex, time: t.timestamp, from: t.from, to: t.to, symbol: t.symbol, contract: t.tokenContract,
  amount: trimUnits(formatUnits(t.amountBaseUnits, t.decimals)), amountBaseUnits: t.amountBaseUnits.toString(),
  block: t.blockNumber.toString(), confirmations: t.confirmations.toString(), final: t.finalised,
});

export function tryWalletResult(i: { address: string; days: TryDays; from: string; to: string; reads: readonly { network: string; outcome: IncomingOutcome }[]; notRead: readonly string[] }): TryWalletResult {
  const facts = new Map<string, ChainTransferFact>(), totals = new Map<string, { network: string; symbol: string; decimals: number; units: bigint; transfers: number }>();
  let lookalikes = 0, unresolved = 0;
  const networks = i.reads.map(({ network, outcome: o }): TryNetwork => {
    if (o.status !== "ok") return { network, name: chainName(network), ok: false, transfers: 0, message: unreadableMessage(network, o.reason) };
    let n = 0;
    for (const t of o.transfers) {
      // zero-value transfers are the usual address-poisoning spam, not payments; one log is counted once
      const key = `${t.network}|${t.txHash}|${t.logIndex}`;
      if (t.amountBaseUnits <= 0n || facts.has(key)) continue;
      facts.set(key, t); n++;
      const k = `${t.network}|${t.tokenContract}`, sum = totals.get(k) ?? { network: t.network, symbol: t.symbol, decimals: t.decimals, units: 0n, transfers: 0 };
      sum.units += t.amountBaseUnits; sum.transfers++; totals.set(k, sum);
    }
    lookalikes += o.nonMatching.length; unresolved += o.unresolved.length;
    return { network, name: chainName(network), ok: true, transfers: n, message: null };
  });
  const all = [...facts.values()].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp) || a.txHash.localeCompare(b.txHash) || a.logIndex - b.logIndex);
  return {
    address: i.address, days: i.days, from: i.from, to: i.to, networks, notRead: i.notRead.map(chainName),
    transfers: all.slice(0, TRY_MAX_ROWS).map(row), total: all.length, notFinal: all.filter((t) => !t.finalised).length,
    totals: [...totals.values()].map((t) => ({ network: t.network, symbol: t.symbol, amount: trimUnits(formatUnits(t.units, t.decimals)), transfers: t.transfers })),
    lookalikes, unresolved,
  };
}

/** The rows as CSV. Every value is a hash, an address, a number, a date or a known name, so no cell can start a formula. */
export function tryWalletCsv(rows: readonly TryTransfer[]): string {
  const head = ["time_utc", "chain", "tx_hash", "log_index", "from", "to", "token", "token_contract", "amount", "amount_base_units", "block", "confirmations", "final"];
  return [head, ...rows.map((t) => [t.time, chainName(t.network), t.txHash, String(t.logIndex), t.from, t.to, t.symbol, t.contract, t.amount, t.amountBaseUnits, t.block, t.confirmations, t.final ? "yes" : "no"])].map((r) => r.join(",")).join("\r\n") + "\r\n";
}
