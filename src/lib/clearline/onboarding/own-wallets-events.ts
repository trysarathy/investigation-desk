/**
 * WOW 1 "Run on my data" progress events and their plain sentences. No chain import, so the page bundle stays
 * browser-safe (the readers use node: modules).
 */
export type OwnWalletEvent =
  | { stage: "reading_transfers"; network: string; transfers: number }
  | { stage: "wallet_unreadable"; network: string; address: string }
  | { stage: "wallets_read"; summary: OwnWalletSummary };

export interface OwnWalletSummary {
  wallets: number;
  /** Wallets whose read failed (reported, never counted as "no transfers"). */
  unreadable: number;
  transfers: number;
  /** Per token symbol from the configured allowlist, e.g. { USDT: 12, USDC: 3 }. Only allowlisted contracts are counted. */
  byToken: Record<string, number>;
  /** Transfers from a contract that is not the canonical USDT/USDC contract for that network (possible counterfeit). */
  otherContracts: number;
  /** Transfers not yet final under the network's finality rule. */
  notFinal: number;
  elapsedMs: number;
}

const NETWORK_NAME: Record<string, string> = { ethereum: "Ethereum", tron: "Tron" };
const fmt = (n: number) => n.toLocaleString("en-GB");

export function ownWalletEventText(e: OwnWalletEvent): string {
  switch (e.stage) {
    case "reading_transfers": return `Read ${fmt(e.transfers)} stablecoin ${e.transfers === 1 ? "transfer" : "transfers"} on ${NETWORK_NAME[e.network] ?? e.network}.`;
    case "wallet_unreadable": return `Could not read ${e.address} on ${NETWORK_NAME[e.network] ?? e.network}. Nothing is counted for it; try again in a minute.`;
    case "wallets_read": {
      const s = e.summary;
      const tokens = Object.entries(s.byToken).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${fmt(v)} ${k}`).join(", ");
      const parts = [`Read ${fmt(s.transfers)} ${s.transfers === 1 ? "transfer" : "transfers"} into ${fmt(s.wallets - s.unreadable)} of ${fmt(s.wallets)} ${s.wallets === 1 ? "wallet" : "wallets"}${tokens ? ` (${tokens})` : ""}.`];
      if (s.notFinal) parts.push(`${fmt(s.notFinal)} not final yet.`);
      if (s.otherContracts) parts.push(`${fmt(s.otherContracts)} from a token contract that is not the real USDT or USDC: shown as a safety alert, never matched.`);
      return parts.join(" ");
    }
  }
}

