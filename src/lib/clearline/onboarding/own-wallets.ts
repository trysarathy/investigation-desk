/**
 * WOW 1 "Run on my data", first half: read the person's own pasted wallets for one month through the v3 connector
 * interface (chainAdapter → readPeriod) and report what was actually read, as progress events. Read-only: the chain
 * client only reads; nothing is saved, nothing is matched here. Matching the transfers to invoices needs the invoices
 * confirmed on the upload page first (the engine never guesses which invoice a bare transfer paid), and the page says so.
 *
 * Pure apart from the injected client: no env, no clock except the injected `now` for elapsed time.
 */
import { TOKENS, normAddress } from "../merchant/config";
import type { ChainClient } from "../merchant/adapters/chain";
import { chainAdapter, readPeriod, type Period } from "../merchant/adapters/source-adapter";
import type { DetectedWallet } from "./wallets";
import type { OwnWalletEvent } from "./own-wallets-events";
export { ownWalletEventText, type OwnWalletEvent, type OwnWalletSummary } from "./own-wallets-events";

/** A calendar month in UTC as [from, to). Build decision B16: onboarding reads UTC months; the entity's timezone applies once a company exists. */
export function monthPeriod(month: string): Period {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) throw new RangeError("period must be a month as YYYY-MM");
  const y = Number(m[1]), mo = Number(m[2]);
  const from = new Date(Date.UTC(y, mo - 1, 1)).toISOString();
  const to = new Date(Date.UTC(y, mo, 1)).toISOString();
  return { from, to };
}

/** Reads every wallet for the period; yields per-network counts, then one summary. The last event is always `wallets_read`. */
export async function* readOwnWallets(client: ChainClient, wallets: readonly DetectedWallet[], period: Period, now: () => number = () => 0): AsyncGenerator<OwnWalletEvent> {
  const start = now();
  const byToken: Record<string, number> = {};
  let unreadable = 0, otherContracts = 0, notFinal = 0, transfers = 0;
  for (const network of ["ethereum", "tron"] as const) {
    const targets = wallets.filter((w) => w.network === network).map((w) => ({ network, address: w.address }));
    if (!targets.length) continue;
    const r = await readPeriod(chainAdapter(client, targets), period);
    for (const s of r.sources) if (!s.ok) { unreadable++; yield { stage: "wallet_unreadable", network, address: s.id.slice(network.length + 1) }; }
    for (const t of r.accepted) {
      const token = TOKENS.find((k) => k.network === t.network && normAddress(t.network, k.contract) === normAddress(t.network, t.tokenContract));
      if (token) byToken[token.symbol] = (byToken[token.symbol] ?? 0) + 1; else otherContracts++;
      if (!t.finalised) notFinal++;
    }
    // A transfer from another contract is still read and reported (counterfeit check), so it counts as read.
    transfers += r.accepted.length;
    yield { stage: "reading_transfers", network, transfers: r.accepted.length };
  }
  yield { stage: "wallets_read", summary: { wallets: wallets.length, unreadable, transfers, byToken, otherContracts, notFinal, elapsedMs: Math.max(0, now() - start) } };
}
