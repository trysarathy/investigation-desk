/**
 * WOW 1 (master prompt v3 §3), step "paste one or more wallet addresses": read whatever the person pasted, find each
 * address, tell Ethereum from Tron, and say which stablecoins Clearline will read for it, from the same token list
 * the chain readers use (`TOKENS`). Read-only: an address is only ever read, never sent to. Every problem is a plain
 * sentence that says what to do next.
 */
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { TOKENS } from "../merchant/config";
import { base58Decode, isTronAddress } from "../merchant/chain/base58";
import { isEip55Checksummed, NETWORK_READ_SPECS } from "../merchant/chain/networks";

export type WalletNetwork = "ethereum" | "tron" | "solana";
/**
 * Solana is offered only while the scheduled pass would follow it (B175): the caller passes `solana: true` exactly when
 * `streamSwitchOn("solana", env)` holds. Off (the default, and every First close path), a Solana address gets a plain
 * sentence and is never listed.
 */
export interface WalletOptions { solana?: boolean }
export interface DetectedWallet {
  /** What the person typed, trimmed. */
  input: string;
  network: WalletNetwork;
  /** Canonical form: lowercase hex for Ethereum (comparison), base58 as given for Tron and Solana (case matters). */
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

/**
 * B178: the one hint under "Wallet addresses" on Setup > Wallets and the Wallets screen's "+ Add wallet", so both forms
 * name exactly the networks `parseWallets` accepts: Solana only while its switches are on (B175).
 */
export function walletAddressHint(opts: WalletOptions = {}): string {
  return `Public addresses only, up to ${MAX_WALLETS}, separated by new lines, commas or spaces. Ethereum 0x…${opts.solana ? ", Tron T… or Solana" : " or Tron T…"}`;
}

const NETWORK_NAME: Record<WalletNetwork, string> = { ethereum: "Ethereum", tron: "Tron", solana: "Solana" };
const keccakHex = (s: string) => bytesToHex(keccak_256(utf8ToBytes(s)));

export function tokensOn(network: WalletNetwork): string[] {
  if (network === "solana") return [...new Set(NETWORK_READ_SPECS.solana.tokens.map((t) => t.symbol))].sort();
  return [...new Set(TOKENS.filter((t) => t.network === network).map((t) => t.symbol))].sort();
}

function tokenContract(address: string): { network: WalletNetwork; symbol: string } | undefined {
  const mint = NETWORK_READ_SPECS.solana.tokens.find((k) => k.contract === address); // base58: compared exactly
  if (mint) return { network: "solana", symbol: mint.symbol };
  const t = TOKENS.find((k) => (k.network === "tron" ? k.contract === address : k.contract.toLowerCase() === address.toLowerCase()));
  return t && (t.network === "ethereum" || t.network === "tron") ? { network: t.network, symbol: t.symbol } : undefined;
}

const list = (xs: readonly string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** One pasted item → a wallet, or a plain-English problem. */
/**
 * A Solana account address is 32 bytes ("Each account has a unique 32-byte address", https://solana.com/docs/core/accounts)
 * written in base58 ("Account address as base-58 encoded string", https://solana.com/docs/rpc/http/getsignaturesforaddress;
 * both read 24 Dec 2026). A TRON address decodes to 25 bytes, so the two never collide: 34 base58 characters starting
 * with T are below 2^200 and can never be 32 bytes.
 */
export function isSolanaAddress(s: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  return base58Decode(s).length === 32;
}

export function detectWallet(raw: string, opts: WalletOptions = {}): DetectedWallet | WalletProblem {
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
  if (isSolanaAddress(input)) {
    if (!opts.solana) return { input, message: "This looks like a Solana address. Clearline does not follow Solana wallets yet, so it was not added." };
    const tokens = tokensOn("solana");
    return { input, network: "solana", address: input, tokens, summary: `Solana wallet · reading ${list(tokens)}` };
  }
  if (/^T/.test(input)) {
    if (input.length !== 34) return { input, message: `Tron addresses are 34 characters starting with T; this one has ${input.length}. Check it was copied in full.` };
    if (!isTronAddress(input)) return { input, message: "This Tron address fails its checksum: a character is probably mistyped. Copy it again from your wallet or provider." };
    const tokens = tokensOn("tron");
    return { input, network: "tron", address: input, tokens, summary: `Tron wallet · reading ${list(tokens)}` };
  }
  if (opts.solana) return { input, message: "Not an Ethereum (0x…), Tron (T…) or Solana address. Check it was copied in full." };
  return { input, message: "Not an Ethereum (0x…) or Tron (T…) address. Clearline reads USDT and USDC on those two networks." };
}

/** Everything the person pasted: split on new lines, commas, semicolons and spaces; duplicates counted once. */
export function parseWallets(text: string, opts: WalletOptions = {}): WalletParse {
  const items = text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean);
  if (items.length > MAX_WALLETS) {
    return { wallets: [], problems: [{ input: `${items.length} items`, message: `That is ${items.length} addresses; add up to ${MAX_WALLETS} at a time.` }], duplicates: 0 };
  }
  const wallets: DetectedWallet[] = [], problems: WalletProblem[] = [];
  const seen = new Set<string>();
  let duplicates = 0;
  for (const item of items) {
    const r = detectWallet(item, opts);
    if ("message" in r) { problems.push(r); continue; }
    const key = `${r.network}:${r.address}`;
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    wallets.push(r);
  }
  return { wallets, problems, duplicates };
}
