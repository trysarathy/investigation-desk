/**
 * v4 M3b (mockup 02-transactions, "To" column): the name an entity gave its receiving wallet (entity_wallets.label),
 * looked up by network and address. EVM addresses compare case-insensitively (hex); Tron and Solana addresses are
 * case-sensitive base58 and compare exactly. Only active wallets of the payment's own entity are used; no match → null
 * (the address itself is shown).
 */
import { isEvm } from "./poisoning";

export interface LabelledWallet { entityId: string; network: string; address: string; label: string }

const key = (network: string, address: string) => `${network}|${isEvm(network) ? address.toLowerCase() : address}`;

export function walletLabeller(wallets: readonly LabelledWallet[]) {
  const by = new Map<string, string>();
  for (const w of wallets) by.set(`${w.entityId}|${key(w.network, w.address)}`, w.label);
  return (entityId: string, network: string, address: string): string | null => by.get(`${entityId}|${key(network, address)}`) ?? null;
}
