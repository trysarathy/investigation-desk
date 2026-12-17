/**
 * WOW 1 (master prompt v3 §3), step "paste one or more wallet addresses": read whatever the person pasted, find each
 * address, tell Ethereum from Tron, and say which stablecoins Clearline will read for it, from the same token list
 * the chain readers use (`TOKENS`). Read-only: an address is only ever read, never sent to. Every problem is a plain
 * sentence that says what to do next.
 */
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { TOKENS } from "../merchant/config";
import { isTronAddress } from "../merchant/chain/base58";
import { isEip55Checksummed } from "../merchant/chain/networks";

export type WalletNetwork = "ethereum" | "tron";
export interface DetectedWallet {
  /** What the person typed, trimmed. */
  input: string;
  network: WalletNetwork;
  /** Canonical form: lowercase hex for Ethereum (comparison), base58 as given for Tron. */
  address: string;
  /** Stablecoins Clearline reads on this network, e.g. ["USDC", "USDT"]. */
  tokens: readonly string[];
  /** One line for the screen: "Ethereum wallet · reading USDC and USDT". */
  summary: string;
}
export interface WalletProblem { input: string; message: string }
export interface WalletParse { wallets: DetectedWallet[]; problems: WalletProblem[]; duplicates: number }

/** More than this in one paste is refused, not truncated, so nothing is silently dropped. */
export const MAX_WALLETS = 50;

const NETWORK_NAME: Record<WalletNetwork, string> = { ethereum: "Ethereum", tron: "Tron" };
const keccakHex = (s: string) => bytesToHex(keccak_256(utf8ToBytes(s)));

export function tokensOn(network: WalletNetwork): string[] {
  return [...new Set(TOKENS.filter((t) => t.network === network).map((t) => t.symbol))].sort();
}

function tokenContract(address: string): { network: WalletNetwork; symbol: string } | undefined {
  const t = TOKENS.find((k) => (k.network === "tron" ? k.contract === address : k.contract.toLowerCase() === address.toLowerCase()));
  return t && (t.network === "ethereum" || t.network === "tron") ? { network: t.network, symbol: t.symbol } : undefined;
}

const list = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** One pasted item → a wallet, or a plain-English problem. */
export function detectWallet(raw: string): DetectedWallet | WalletProblem {
  const input = raw.trim();
  const contract = tokenContract(input);
  if (contract) {
    return { input, message: `This is the ${contract.symbol} token contract on ${NETWORK_NAME[contract.network]}, not a wallet. Paste the address your customers pay into.` };
  }
  if (/^0x/i.test(input)) {
    const hex = input.slice(2);
    if (!/^[0-9a-fA-F]*$/.test(hex)) return { input, message: "Ethereum addresses use only 0–9 and a–f after 0x. Check for a stray character." };
    if (hex.length !== 40) return { input, message: `Ethereum addresses are 0x followed by 40 characters; this one has ${hex.length}. Check it was copied in full.` };
    if (/^0+$/.test(hex)) return { input, message: "This is the zero address, which no one can receive at. Paste your receiving wallet." };
    const mixed = /[a-f]/.test(hex) && /[A-F]/.test(hex);
    if (mixed && !isEip55Checksummed(input, keccakHex)) {
      return { input, message: "This Ethereum address fails its checksum: a character is probably mistyped. Copy it again from your wallet or provider." };
    }
    const tokens = tokensOn("ethereum");
    return { input, network: "ethereum", address: input.toLowerCase(), tokens, summary: `Ethereum wallet · reading ${list(tokens)}` };
  }
  if (/^T/.test(input)) {
    if (input.length !== 34) return { input, message: `Tron addresses are 34 characters starting with T; this one has ${input.length}. Check it was copied in full.` };
    if (!isTronAddress(input)) return { input, message: "This Tron address fails its checksum: a character is probably mistyped. Copy it again from your wallet or provider." };
    const tokens = tokensOn("tron");
    return { input, network: "tron", address: input, tokens, summary: `Tron wallet · reading ${list(tokens)}` };
  }
  return { input, message: "Not an Ethereum (0x…) or Tron (T…) address. Clearline reads USDT and USDC on those two networks." };
}

/** Everything the person pasted: split on new lines, commas, semicolons and spaces; duplicates counted once. */
export function parseWallets(text: string): WalletParse {
  const items = text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  if (items.length > MAX_WALLETS) {
    return { wallets: [], problems: [{ input: `${items.length} items`, message: `That is ${items.length} addresses; add up to ${MAX_WALLETS} at a time.` }], duplicates: 0 };
  }
  const wallets: DetectedWallet[] = [], problems: WalletProblem[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const item of items) {
    const r = detectWallet(item);
    if ("message" in r) { problems.push(r); continue; }
    const key = `${r.network}:${r.address}`;
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    wallets.push(r);
  }
  return { wallets, problems, duplicates };
}
