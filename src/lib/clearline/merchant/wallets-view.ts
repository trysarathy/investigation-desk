/**
 * v4 M3b (mockup 06-wallets): the Wallets screen's rows, from stored records only. Pure: no I/O, no clock.
 *
 * - Listed wallets are the entity_wallets rows (active and removed); a removed wallet keeps its history.
 * - Deposit addresses are the receiving addresses of stored on-chain transfers that no active wallet lists
 *   (usually a payment provider's per-order addresses).
 * - Counterparty wallets are the sending addresses of those transfers.
 * A provider's claim is not a chain fact and is never counted (chainFactsOnce). A token is named from the
 * issuer-contract list, never from what it calls itself: anything else is "unlisted" and never enters an amount.
 * There is no balance column: Clearline stores transfers, not balances, and reads no USD price for one.
 */
import { formatUnits } from "@/lib/chain/abi";
import { NETWORK_READ_SPECS } from "./chain/networks";
import { finalityPolicyFor } from "./chain/finality";
import type { ChainNetwork } from "./chain/model";
import { chainFactsOnce, trimUnits, type ChainFact } from "./overview";
import { isEvm } from "./poisoning";
import { tokenKey } from "./config";
import type { SyncView } from "./sync-view";

export interface WalletRecord { id: string; entityId: string; network: string; address: string; label: string; status: string }
export interface WalletFact extends ChainFact { entityId: string | null; tokenContract: string; from: string; to: string; block: number; readAt: string | null }
export interface TokenName { network: string; contract: string; symbol: string }

export const WALLET_TABS = ["listed", "deposit", "counterparty", "removed"] as const;
export type WalletTab = (typeof WALLET_TABS)[number];
export const WALLET_TAB_LABEL: Record<WalletTab, string> = { listed: "Your wallets", deposit: "Deposit addresses", counterparty: "Counterparty wallets", removed: "Removed" };
/**
 * B202: "Your wallets" with none listed is not a dead end when payments already arrived on deposit addresses (a
 * company that receives through its payment provider, as the Kestrelbay sample does): the empty state links the
 * Deposit addresses tab with its count. Null when there is none to show.
 */
export function depositLinkWhenNoneListed(listed: number, deposit: number): { href: string; text: string } | null {
  if (listed > 0 || deposit <= 0) return null;
  return { href: "?tab=deposit", text: `See the ${deposit.toLocaleString("en-US")} deposit address${deposit === 1 ? "" : "es"} payments arrived on.` };
}
/**
 * The tab asked for, else the one the page opens on. B372 (mockup 06-wallets-dark opens on the wallets payments
 * arrive on): with no wallet listed and payments already received on deposit addresses (a company that receives
 * through its payment provider, as the Kestrelbay sample does), the page opens on Deposit addresses rather than an
 * empty "Your wallets"; once one wallet is listed it opens on "Your wallets" again. Counts are optional so the
 * exports route keeps its own default ("Your wallets").
 */
export const walletTab = (v: string | null | undefined, counts?: { listed: number; deposit: number }): WalletTab =>
  (WALLET_TABS as readonly string[]).includes(v ?? "") ? (v as WalletTab) : counts && counts.listed === 0 && counts.deposit > 0 ? "deposit" : "listed";

/** B372: the number beside the title counts the tab the page opens on: the listed wallets, or the deposit addresses when none is listed. */
export function walletsTitleCount(listed: number, deposit: number): { count: number; noun: string } {
  const open = walletTab(undefined, { listed, deposit });
  const count = open === "deposit" ? deposit : listed;
  return { count, noun: open === "deposit" ? `deposit address${count === 1 ? "" : "es"}` : `wallet${count === 1 ? "" : "s"} listed` };
}

export interface WalletRow {
  key: string;
  /** The stored wallet's id; null for an address only seen in transfers. */
  id: string | null;
  entityId: string; network: string; address: string;
  label: string | null;
  tokens: string[];
  /** Exact token amounts of the last 30 days, one per symbol. */
  amounts30d: { symbol: string; amount: string }[];
  transfers30d: number; transfersAll: number;
  /** Transfers of a token whose contract is not on the issuer list. Counted apart, never in an amount. */
  unlisted: number;
  lastBlock: number | null; lastAt: string | null;
  /** Blocks behind the newest one; null when the wallet is only read at a reconciliation. */
  lag: number | null;
  status: string; tone: "ok" | "warn" | "neutral";
}

const DAY = 86_400_000;
/** "3759.00" → "3,759.00": the string only, never through a float. */
const grouped = (v: string) => { const [i, f] = v.split("."); return `${i.replace(/\B(?=(\d{3})+$)/g, ",")}.${f}`; };
const SEEDED = new Set(["recorded_fixture", "seed_fictional"]);
/** EVM addresses compare without case (hex); Tron and Solana base58 exactly. */
export const walletKey = (entityId: string, network: string, address: string) => `${entityId}|${network}|${isEvm(network) ? address.toLowerCase() : address}`;

export function walletViews(i: { wallets: readonly WalletRecord[]; facts: readonly WalletFact[]; tokens: readonly TokenName[]; now: number; /** By wallet id: what the continuous reader says (sync-view.ts). */ sync?: ReadonlyMap<string, SyncView> }): Record<WalletTab, WalletRow[]> {
  const symbols = new Map(i.tokens.map((t) => [tokenKey(t.network, t.contract), t.symbol]));
  const received = new Map<string, WalletFact[]>(), sent = new Map<string, WalletFact[]>();
  const push = (m: Map<string, WalletFact[]>, k: string, f: WalletFact) => { const had = m.get(k); if (had) had.push(f); else m.set(k, [f]); };
  for (const f of chainFactsOnce(i.facts)) {
    push(received, walletKey(f.entityId ?? "", f.network, f.to), f);
    push(sent, walletKey(f.entityId ?? "", f.network, f.from), f);
  }

  const row = (w: { id: string | null; key: string; entityId: string; network: string; address: string; label: string | null }, facts: readonly WalletFact[]): WalletRow => {
    const sums = new Map<string, { decimals: number; units: bigint }>(), tokens = new Set<string>();
    let transfers30d = 0, unlisted = 0, last: WalletFact | null = null, readAt: string | null = null;
    for (const f of facts) {
      if (!last || f.block > last.block) last = f;
      if (f.readAt && (!readAt || f.readAt > readAt)) readAt = f.readAt;
      const symbol = symbols.get(tokenKey(f.network, f.tokenContract));
      if (!symbol) { unlisted += 1; continue; }
      tokens.add(symbol);
      const at = Date.parse(f.blockTime);
      if (at > i.now || at < i.now - 30 * DAY) continue;
      transfers30d += 1;
      const had = sums.get(symbol) ?? { decimals: f.decimals, units: 0n };
      const d = Math.max(had.decimals, f.decimals);
      sums.set(symbol, { decimals: d, units: had.units * 10n ** BigInt(d - had.decimals) + BigInt(f.amountBaseUnits) * 10n ** BigInt(d - f.decimals) });
    }
    const sync = w.id ? i.sync?.get(w.id) : undefined;
    const seeded = facts.length > 0 && facts.every((f) => SEEDED.has(f.source));
    return {
      ...w, tokens: [...tokens].sort(), transfers30d, transfersAll: facts.length, unlisted,
      amounts30d: [...sums].sort(([a], [b]) => a.localeCompare(b)).map(([symbol, s]) => ({ symbol, amount: grouped(trimUnits(formatUnits(s.units, s.decimals))) })),
      lastBlock: sync ? sync.lastBlock : last?.block ?? null, lag: sync?.lag ?? null, lastAt: last?.blockTime ?? null,
      // "Synced" only ever comes from the continuous reader; a wallet read at a reconciliation says when (B61)
      status: sync ? sync.status : facts.length === 0 ? "No transfers read yet" : seeded ? "Recorded, not live" : readAt ? `Read ${readAt.slice(0, 16).replace("T", " ")} UTC` : "Read",
      tone: sync ? sync.tone : facts.length > 0 && !seeded ? "ok" : "neutral",
    };
  };

  const listed = (status: "active" | "removed") => i.wallets.filter((w) => (w.status === "removed") === (status === "removed"))
    .map((w) => row({ id: w.id, key: w.id, entityId: w.entityId, network: w.network, address: w.address, label: w.label }, received.get(walletKey(w.entityId, w.network, w.address)) ?? []));
  const active = new Map(i.wallets.filter((w) => w.status !== "removed").map((w) => [walletKey(w.entityId, w.network, w.address), w.label]));
  const seen = (m: Map<string, WalletFact[]>, side: "to" | "from") => [...m].filter(([k]) => side === "from" || !active.has(k))
    .map(([key, fs]) => row({ id: null, key, entityId: fs[0].entityId ?? "", network: fs[0].network, address: fs[0][side], label: active.get(key) ?? null }, fs))
    .sort((a, b) => (b.lastAt ?? "").localeCompare(a.lastAt ?? "") || a.key.localeCompare(b.key));
  return { listed: listed("active"), deposit: seen(received, "to"), counterparty: seen(sent, "from"), removed: listed("removed") };
}

export interface DepthRow { network: string; floor: string; final: string; enabled: boolean }

/** Short, one line, as mockup 06's "Final after" column ("finalized"): the row already names the chain (B301). */
const FINAL_WORDS: Record<string, string> = {
  finalized_checkpoint: "finalized checkpoint", solidified: "solidified block", finalized_tag: "finalized block",
  commitment: "finalized commitment", depth: "depth only",
};

/** The confirmation-depth table: the configured floor (raised, never lowered, by the environment) and the finality rule the readers apply. */
export function depthRows(networks: readonly { network: string; confirmationsRequired: number; enabled: boolean }[], env: Record<string, string | undefined> = {}): DepthRow[] {
  // network_config writes "arbitrum-one"; the readers (and the depth override's name) "arbitrum_one"
  return networks.map((n) => ({ ...n, network: n.network.replaceAll("-", "_") })).filter((n) => n.network in NETWORK_READ_SPECS).map((n) => {
    const p = finalityPolicyFor(n.network, n.confirmationsRequired, env);
    const kind = p.kind === "depth" ? NETWORK_READ_SPECS[n.network as ChainNetwork].finality.kind : p.kind;
    return { network: n.network, floor: `${p.confirmations.toLocaleString("en-US")} ${p.confirmations === 1 ? "block" : "blocks"}`, final: FINAL_WORDS[kind], enabled: n.enabled };
  }).sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.network.localeCompare(b.network));
}

/**
 * v4 M3b (mockup 06-wallets) "Export CSV": the open tab's rows, as on screen. Amounts are exact decimal strings with
 * no grouping (one "SYMBOL amount" per token, joined by "; "), so a spreadsheet never rounds them through a float.
 * The amount column is named for what the tab shows: sent for counterparty wallets, received for the rest.
 */
export function walletCsvRows(tab: WalletTab, rows: readonly WalletRow[]): string[][] {
  return [["label", "entity", "network", "address", "tokens", tab === "counterparty" ? "sent_30d" : "received_30d", "transfers_30d", "transfers_all", "unlisted_token_transfers", "last_block", "last_transfer_at", "lag_blocks", "read_status"],
    ...rows.map((r) => [r.label ?? "", r.entityId, r.network, r.address, r.tokens.join("; "), r.amounts30d.map((a) => `${a.symbol} ${a.amount.replaceAll(",", "")}`).join("; "),
      String(r.transfers30d), String(r.transfersAll), String(r.unlisted), r.lastBlock === null ? "" : String(r.lastBlock), r.lastAt ?? "", r.lag === null ? "" : String(r.lag), r.status])];
}
