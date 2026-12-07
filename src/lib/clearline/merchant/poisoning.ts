/**
 * A3: wrong network and address poisoning, two ways a stablecoin payment goes astray without any contract being fake.
 * - Wrong network: one EVM address is valid on every EVM chain, so a customer can pay an Ethereum deposit address on
 *   Polygon (or Base, Arbitrum). The funds are not at the provider; they are never credited.
 * - Address poisoning: an attacker sends zero-value or dust transfers from an address that matches a real one at its
 *   visible ends, hoping the victim later copies it from their history. A payment to such a look-alike is lost.
 * Addresses are always compared whole; the visible ends are used only to flag a look-alike, never to match.
 */
import { normAddress } from "./config";
import type { NetworkId } from "./types";

/** The EVM networks Clearline knows: one address string is a valid address on each of them. */
export const EVM_NETWORKS: readonly NetworkId[] = ["ethereum", "polygon", "arbitrum_one", "base"];
export const isEvm = (n: string): boolean => (EVM_NETWORKS as readonly string[]).includes(n);

/** [ASSUMPTION: 4] characters a wallet shows at each end of an address ("0xAbCd…1234", "TQx4…7Vn9"). */
export const VISIBLE_ENDS = 4;

const body = (network: string, a: string) => { const x = normAddress(network, a); return isEvm(network) ? x.replace(/^0x/, "") : x; };

/** Whether two addresses are different but share the first and last VISIBLE_ENDS characters. */
export function looksAlike(network: string, a: string, b: string): boolean {
  const x = body(network, a), y = body(network, b);
  if (x === y || x.length !== y.length || x.length <= 2 * VISIBLE_ENDS) return false;
  return x.slice(0, VISIBLE_ENDS) === y.slice(0, VISIBLE_ENDS) && x.slice(-VISIBLE_ENDS) === y.slice(-VISIBLE_ENDS);
}

/** "TQx4cG…s7Vn9F": an address shortened the way a wallet shows it, for explanations. */
export const shortAddress = (a: string): string => (a.length > 16 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a);
