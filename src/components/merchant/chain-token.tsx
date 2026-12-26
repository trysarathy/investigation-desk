import { NETWORKS } from "@/lib/clearline/merchant/config";
import m from "./merchant.module.css";

/**
 * v4 M3b (mockup 02-transactions): chain and token marks for dense tables. A letter in a small round tile, not a
 * brand logo (no third-party artwork is copied). Blue for Base and USDC (the mockup), blue-grey for the others; the
 * name is always written next to the mark, so nothing depends on the colour.
 */
const STRONG_NETWORKS = new Set(["base"]);
const STRONG_TOKENS = new Set(["USDC"]);
/** The mockup's marks: "$" for USDC, "T" for USDT; any other token its first letter. */
const TOKEN_LETTER: Record<string, string> = { USDC: "$", USDT: "T" };

/** True for a chain Clearline reads (a row for a file, such as the provider export, gets no mark). */
export const isNetwork = (key: string): boolean => NETWORKS.some((n) => n.network === key);

export function networkName(network: string): string {
  return NETWORKS.find((n) => n.network === network)?.name ?? network;
}

function Mark({ letter, strong }: { letter: string; strong: boolean }) {
  return <span className={`${m.mark} ${strong ? m.markStrong : ""}`} aria-hidden="true">{letter}</span>;
}

/** `label`: the page's own name for the chain (e.g. the Overview Connectors "Source"), when it already has one. */
export function ChainBadge({ network, label }: { network: string; label?: string }) {
  const name = label ?? networkName(network);
  return <span className={m.markRow} data-testid="chain-badge"><Mark letter={name.charAt(0).toUpperCase()} strong={STRONG_NETWORKS.has(network)} />{name}</span>;
}

export function TokenBadge({ symbol }: { symbol: string }) {
  return <span className={m.markRow} data-testid="token-badge"><Mark letter={TOKEN_LETTER[symbol] ?? symbol.charAt(0).toUpperCase()} strong={STRONG_TOKENS.has(symbol)} />{symbol}</span>;
}
