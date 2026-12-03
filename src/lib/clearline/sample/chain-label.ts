/**
 * v1/email-access part B: the evidence host every chain fact of a sample company carries (src/server/sample-company/
 * chain.ts). A fact with this host was served from the sample pack, never read from a chain, so the screens and packs
 * name it as such and never call it chain-verified. Pure constants.
 */
export const SAMPLE_CHAIN_HOST = "Sample chain data (fictional)" as const;
export const SAMPLE_CHAIN_VERIFICATION = "Sample chain data (fictional), not chain-verified" as const;
