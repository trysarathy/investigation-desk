/**
 * v4 M4: the data of the sales demo workspace. One fictional Singapore merchant, 60 days, about 300 stablecoin transfers
 * on Ethereum, Base, Tron and Solana against about 200 invoices, with a believable set of exceptions. Pure and
 * deterministic (the seeded synthetic generator): every company, address and hash is invented, and the only real values
 * are the issuers' public token contracts. Outcomes come from the matching engine, never written in here.
 */
import { defaultPolicyFor } from "../merchant/config";
import type { FiatCurrency, ReconcileInput } from "../merchant/types";
import { TARGET_POLICY, generateWorld, toReconcileInput, type SyntheticWorld, type WorldParams } from "../synthetic";
import { SGT, type WorldEntitySpec } from "../synthetic/world";

export const WORKSPACE_LABEL = "Sample data" as const;
export const WORKSPACE_DAYS = 60;
export const WORKSPACE_ORDERS = 205;

export const WORKSPACE_ENTITIES: readonly WorldEntitySpec[] = [
  { id: "KB-SG", code: "SG", name: "Kestrelbay Pte. Ltd.", currency: "SGD", timeZone: SGT, ledger: "LEDGER-KB-SG", bankAccountId: "KB-SGD-OPS-SAMPLE-01", share: 0.65 },
  { id: "KB-SG-USD", code: "SU", name: "Kestrelbay Pte. Ltd., USD account", currency: "USD", timeZone: SGT, ledger: "LEDGER-KB-SG", bankAccountId: "KB-USD-OPS-SAMPLE-02", share: 0.35 },
];

/** Each entity's bank account as a bank_accounts row: a masked number only, fictional. */
export const WORKSPACE_BANK_ACCOUNTS: Readonly<Record<string, { name: string; last4: string; bankName: string }>> = {
  "KB-SG": { name: "KB-SGD-OPS-SAMPLE-01 (SGD operating)", last4: "KB01", bankName: "Fictional Harbour Bank (sample)" },
  "KB-SG-USD": { name: "KB-USD-OPS-SAMPLE-02 (USD operating)", last4: "KB02", bankName: "Fictional Harbour Bank (sample)" },
};

/** Invented names, each marked "(sample)" so none can be read as a real customer. */
const CUSTOMER_NAMES = [
  "Marrowfen", "Tolvane", "Ospreyglen", "Quillharrow", "Brindlemoor", "Saltwick Oru", "Pellamere", "Dunvarrow", "Ferncastle Io", "Larkspindle",
  "Ambervolt Tai", "Hollowmere", "Zephyrine Kade", "Wrenmarch", "Coralquay Nine", "Thistledown Ora", "Vantrell Bay", "Mossgrave", "Ivorytide", "Kaldermoor",
  "Rookhaven Lin", "Sablecrest Umi", "Tidewhistle", "Umberlane", "Velloway", "Willowmarch Sen", "Yarrowgate", "Foxmere Tal", "Glasswing Ito", "Harrowmint",
].map((n) => `${n} (sample)`);

/** Shares of the invoices per situation [ASSUMPTION, chosen to show every exception type, not taken from data]. */
const MIX: NonNullable<WorldParams["mix"]> = {
  partial_completed: 0.33, partial_open: 0.02, sender_side_fee: 0.05, underpayment_within: 0.02, underpayment_beyond: 0.02, overpayment_within: 0.02, overpayment_beyond: 0.015,
  requote_within: 0.01, requote_beyond: 0.005, rate_difference: 0.03, credit_mismatch: 0.005, duplicate_amount: 0.01, amount_coincidence: 0.01, held_by_provider: 0.005, unknown_batch: 0.005,
  pending_claimed_paid: 0.005, pending_claim: 0.005, no_chain_transfer: 0.005, lookalike_token: 0.005, late_settlement: 0.02, policy_band_small: 0.005, policy_band_large: 0.005, unpaid: 0.05, duplicate_payment: 0.01,
};

export function workspaceParams(firstDay: string): WorldParams {
  return {
    seed: 20_261_221, month: firstDay.slice(0, 7), startDate: firstDay, activeDays: WORKSPACE_DAYS, paymentCount: WORKSPACE_ORDERS, policy: TARGET_POLICY,
    entities: WORKSPACE_ENTITIES, providerName: "Sample Pay (fictional)", customerCount: CUSTOMER_NAMES.length, customerNames: CUSTOMER_NAMES,
    bankAccounts: WORKSPACE_ENTITIES.map((e) => ({ accountId: e.bankAccountId, currency: e.currency, bankName: "Fictional Harbour Bank (sample)", holderName: e.name, openingBalanceMinor: 12_400_000n })),
    chains: ["ethereum", "base", "tron", "solana"], chainWeights: { base: 35, tron: 30, ethereum: 10, solana: 15 }, mix: MIX,
    extras: { unattributed: 0.07, unattributed_amount_coincidence: 0.01, disabled_network: 0.01, lookalike_unattributed: 0.01, refund: 0.02, poisoned_deposit: 0.01 },
    orderIdFor: (code, n) => `INV-${(code === "SG" ? 2_000 : 6_000) + n}`,
  };
}

export interface WorkspaceData { label: typeof WORKSPACE_LABEL; world: SyntheticWorld; inputs: ReconcileInput[] }

/** The whole sample for the 60 days that start on `firstDay` (YYYY-MM-DD, UTC): one engine input per entity, under its default policy. */
export function workspaceData(firstDay: string): WorkspaceData {
  const world = generateWorld(workspaceParams(firstDay));
  // Transactions shows a USD line only from a recorded token/USD rate of the payment's own entity (decision B64). The USD
  // entity has them; the SGD one gets the same daily fixes under its own source name, because a rate is stored once per
  // organisation, pair, source and time.
  const usd = world.fxRates.filter((r) => r.pair.endsWith("/USD")).map((r) => ({ ...r, source: `${r.source}, USD reference` }));
  return {
    label: WORKSPACE_LABEL, world,
    inputs: WORKSPACE_ENTITIES.map((e) => {
      const input = toReconcileInput(world, e.id);
      return { ...input, fxRates: e.currency === "USD" ? input.fxRates : [...input.fxRates, ...usd], policy: defaultPolicyFor(e.currency as FiatCurrency) };
    }),
  };
}
