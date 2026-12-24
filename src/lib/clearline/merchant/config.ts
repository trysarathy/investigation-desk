import { CURRENCIES } from "../money";
import type { FiatCurrency, MerchantPolicy, NetworkConfig, TokenConfig } from "./types";

/** Minor-unit exponents. SGD and USD reuse rc5's table; AED is added here (2 decimals). */
export const FIAT_DECIMALS: Readonly<Record<FiatCurrency, number>> = { SGD: CURRENCIES.SGD, USD: CURRENCIES.USD, AED: 2 };

/** Seeded networks. TRON and Ethereum are enabled; the rest are present but disabled. */
export const NETWORKS: readonly NetworkConfig[] = [
  // 19: checked 24 Dec 2026 (B170), https://tronprotocol.github.io/documentation-en/mechanism-algorithm/dpos : a block is
  // solidified once at least 70% of the active SRs (19 of 27) have built on it, i.e. its producer and 18 other distinct
  // SRs; blocks come every ~3 s. The continuous reader also waits for TRON's own `finalized` (solidified) block.
  { network: "tron", name: "TRON", confirmationsRequired: 19, enabled: true },
  { network: "ethereum", name: "Ethereum", chainId: 1, confirmationsRequired: 12, enabled: true }, // [ASSUMPTION] 12 confirmations
  { network: "polygon", name: "Polygon", chainId: 137, confirmationsRequired: 128, enabled: false },
  { network: "solana", name: "Solana", confirmationsRequired: 32, enabled: false },
  { network: "arbitrum_one", name: "Arbitrum One", chainId: 42161, confirmationsRequired: 20, enabled: false },
  { network: "ton", name: "TON", confirmationsRequired: 1, enabled: false },
  { network: "base", name: "Base", chainId: 8453, confirmationsRequired: 12, enabled: false },
];

/** The only real values: public token contracts. rc7 adds USDT on Ethereum (the prompt asks for USDT/USDC ERC-20). */
export const USDT_TRON = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
export const USDC_ETHEREUM = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
export const USDT_ETHEREUM = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
export const TOKENS: readonly TokenConfig[] = [
  { network: "tron", contract: USDT_TRON, symbol: "USDT", decimals: 6 },
  { network: "ethereum", contract: USDC_ETHEREUM, symbol: "USDC", decimals: 6 },
  { network: "ethereum", contract: USDT_ETHEREUM, symbol: "USDT", decimals: 6 },
];

/**
 * Founder decision (rc7): per-entity policy, band = the LARGER of 0.5% of the invoice or a fixed amount per
 * currency (SGD 5.00, USD 5.00, AED 20.00). Editable per entity by an Admin.
 * [ASSUMPTION] the write-off threshold defaults to the same fixed amount per currency.
 */
export const TOLERANCE_FIXED_MINOR: Readonly<Record<FiatCurrency, bigint>> = { SGD: 500n, USD: 500n, AED: 2000n };

export const defaultPolicyFor = (currency: FiatCurrency): MerchantPolicy => ({
  ...DEFAULT_POLICY, toleranceAbsMinor: TOLERANCE_FIXED_MINOR[currency], writeoffThresholdMinor: TOLERANCE_FIXED_MINOR[currency],
});

/** The SGD default (kept for callers that predate per-currency defaults). */
export const DEFAULT_POLICY: MerchantPolicy = {
  tolerancePct: 50,
  toleranceAbsMinor: 500n,
  toleranceCombine: "larger",
  writeoffThresholdMinor: 500n,
  approverRoles: ["finance_approver"],
  allowImportedBankLinesAsVerified: false,
  // [ASSUMPTION] a sender-side (exchange/network) fee is at most 2.000000 token units; anything larger is an
  // underpayment (the founder's Case 3 calls its 3.50 USD gap a "shortfall"). Editable per entity.
  senderFeeBoundBaseUnits: 2_000_000n,
};

/** EVM addresses compare case-insensitively; TRON and Solana (base58) addresses are case-sensitive. */
export const normAddress = (network: string, address: string): string => (network === "tron" || network === "solana" ? address : address.toLowerCase());
/**
 * v4 M2 (B177): one key for "which token is this" (network + contract or mint), used wherever a stored transfer is
 * named from the issuer list. EVM contracts are hex, so case is only a checksum and is ignored; a TRON contract and a
 * Solana mint are base58, where upper and lower case are different characters (TRON: base58check addresses,
 * https://developers.tron.network/docs/account ; Solana: base58 public keys, https://solana.com/docs/core/accounts/account-structure ).
 * Lower-casing them would let a contract that differs from USDT/USDC only in case be named USDT/USDC.
 */
export const tokenKey = (network: string, contract: string): string => `${network}|${normAddress(network, contract)}`;
