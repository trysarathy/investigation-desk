/**
 * The clear line for a merchant-engine payment (master prompt v3 §3 WOW 3, W3 on /control): maps a stored match
 * record onto the five rail stages Invoice → Provider record → On-chain transfer → Settlement batch → Bank credit, so
 * the /control payments and exceptions tables (MiniRail) and the payment page (EvidenceRail) say the same thing.
 * Pure; no React, no database. Same reading as B17 for the file-based /payments, with the batch leg the merchant
 * engine does track (decision B49):
 * - A provider record is a claim: proven only when an on-chain transfer is also linked, otherwise "claimed".
 * - A transfer that is seen but not final yet is pending, never proven. No transfer at all is missing (crimson break).
 * - A batch is proven only when it ties to the cent; held, proposed or not yet in a batch is pending, saying why.
 * - The bank credit is proven only when the payment is settled (tied and the bank evidence is at least
 *   imported_two_person_confirmed); a bank line that is not confirmed yet is pending.
 */
import type { RailInput } from "@/components/ui/rail";

export interface MerchantRailInput {
  transfers: number;
  pendingTransfers: number;
  providerRecords: number;
  /** status is the stored bank part's status (not_in_batch, in_batch, held_by_provider, proposed_grouping); anything else reads as "not in a batch yet". */
  bank: { status: string; batchTied: boolean; hasBankLine: boolean; settled: boolean };
}

/** The same input from the per-row parts summary the /control payments table already loads (no extra query). */
export function railInputOfParts(p: {
  chain: { transfers: number; pending: number };
  provider: { records: number };
  bank: { status: string; tied: boolean; imported: boolean; settled: boolean };
}): MerchantRailInput {
  return { transfers: p.chain.transfers, pendingTransfers: p.chain.pending, providerRecords: p.provider.records,
    bank: { status: p.bank.status, batchTied: p.bank.tied, hasBankLine: p.bank.imported, settled: p.bank.settled } };
}

export function railFromMatch(m: MerchantRailInput): RailInput {
  const chainProven = m.transfers > 0;
  const chain = chainProven ? { state: "proven" as const }
    : m.pendingTransfers > 0 ? { state: "pending" as const, waitingFor: "the on-chain transfer to be final" }
      : { state: "missing" as const };
  const provider = m.providerRecords === 0 ? { state: "pending" as const, waitingFor: "a provider record for this payment" }
    : chainProven ? { state: "proven" as const } : { state: "claimed" as const };
  const b = m.bank;
  const settlement = b.status === "in_batch" ? (b.batchTied ? { state: "proven" as const } : { state: "pending" as const, waitingFor: "the settlement batch to tie to the cent" })
    : b.status === "held_by_provider" ? { state: "pending" as const, waitingFor: "the provider to release the held payment into a batch" }
      : b.status === "proposed_grouping" ? { state: "pending" as const, waitingFor: "a person to confirm the proposed batch grouping" }
        : { state: "pending" as const, waitingFor: "a settlement batch" };
  const bank = b.settled ? { state: "proven" as const }
    : b.hasBankLine ? { state: "pending" as const, waitingFor: "the bank evidence to be confirmed by a second person" }
      : { state: "pending" as const, waitingFor: "a bank statement line" };
  return [
    { stage: "invoice", state: "proven" },
    { stage: "provider", ...provider },
    { stage: "chain", ...chain },
    { stage: "settlement", ...settlement },
    { stage: "bank", ...bank },
  ];
}
