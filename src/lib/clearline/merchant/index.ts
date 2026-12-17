/** rc6 merchant reconciliation: a pure, deterministic engine. Read-only domain; nothing moves money or tokens. */
export * from "./types";
export { DEFAULT_POLICY, TOLERANCE_FIXED_MINOR, defaultPolicyFor, FIAT_DECIMALS, NETWORKS, TOKENS, USDT_TRON, USDC_ETHEREUM } from "./config";
export { parseRate, divRoundHalfUp, toFiatMinor, rateRoundingToleranceMinor, bpsOf, fmtFiat, fmtToken, fmtPct, localDate } from "./amounts";
export { RULES, JOURNAL_RULES, type RuleId, type JournalRuleId } from "./rules";
export { matchPayments, type MatchOutput } from "./match";
export { buildBridges, bankLineEvidence, type BatchBridge, type BridgeLine, type BridgeLineKind, type ProposedGrouping } from "./bridge";
export { reconcile, type ReconcileResult } from "./reconcile";
export { rankCandidates, FS_PARAMS, RANK_BANDS, CLOSE_CALL_BITS, type RankPayment, type RankInvoice, type RankedCandidate, type RankResult, type FieldEvidence } from "./rank";
export { proposeSplit, SPLIT_LIMITS, type SplitProposal, type SplitCombo, type SplitInvoice, type SplitStatus } from "./split";
export { explainMatch, decidingEvidence, BAND_RULE, type MatchBand, type MatchExplanation } from "./explain";
export { proposeJournals, accountBalance, MERCHANT_ACCOUNTS, type JournalProposal, type JournalLine, type MerchantAccount } from "./journal";
export { SECTION7_COVERAGE, type Section7Case, type EntryCase, type NoEntryCase } from "./section7-coverage";
