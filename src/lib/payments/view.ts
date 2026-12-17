// View models for the payments screens. Pure; the server renders them.

import { displayAmount } from "../format";
import type { RailInput } from "@/components/ui/rail";
import { railFromLegs } from "./rail";
import { CHAIN_NAMES } from "../types";
import type { EvidenceStatus } from "../types";
import { describe } from "./match";
import type { PaymentsData } from "./store";
import type { InboxItem } from "./inbox";
import { EXCEPTION_LABELS, type PaymentExceptionCode } from "./exceptions";
import type { CanonicalPayment, Leg, LegName, PaymentRecord, ProviderRecord, ReviewReason, ReviewTarget, SourceRef } from "./types";

export const LEG_ORDER: LegName[] = ["instruction", "chain", "provider", "bank", "ledger"];
export const LEG_LABELS: Record<ReviewTarget, string> = {
  instruction: "Instruction", chain: "On-chain", provider: "Provider", bank: "Bank", ledger: "Ledger", returns: "Returns", fees: "Fees",
};

export const REVIEW_REASONS: Record<ReviewReason, string> = {
  multiple_candidates: "Several candidates",
  conflicting_ids: "Identifiers disagree",
  conflicting_record: "Record arrived with different content",
  chain_mismatch: "Chain doesn't match",
  provider_leg_not_linked: "Provider leg not linked",
  direction_changed: "Direction changed",
};

/** Without File A, deposit ledger rows can't be told from payouts, so they can't be matched. */
export function fileABanner({ fileALoaded, depositLedgerRows }: { fileALoaded: boolean; depositLedgerRows: number }): string | undefined {
  return !fileALoaded && depositLedgerRows > 0 ? "Load File A to match deposit ledger rows." : undefined;
}

export function legStatus(l: Leg): { status: EvidenceStatus; label: string } {
  switch (l.state) {
    case "linked": return l.reviewId ? { status: "warn", label: "Linked, under review" } : { status: "pass", label: "Linked" };
    case "needs_review": return { status: "warn", label: "Needs review" };
    case "missing": return { status: "warn", label: l.suggestions.length ? `Missing · ${l.suggestions.length} to check` : "Missing" };
    case "unknown": return { status: "info", label: "Unknown" };
    case "not_applicable": return { status: "info", label: "No records" };
  }
}

export function recordIndex(data: PaymentsData): Map<string, PaymentRecord> {
  return new Map([...data.records.instruction, ...data.records.provider, ...data.records.bank, ...data.chain.transfers].map((r) => [r.recordId, r]));
}

export interface PaymentRow {
  paymentId: string;
  title: string;
  amount?: string;
  asset?: string;
  chain?: string;
  providerStatus?: { raw: string; meaning: ProviderRecord["statusMeaning"]; provider: string };
  legs: { leg: LegName; status: EvidenceStatus; label: string }[];
  /** The clear line for this payment (MiniRail in the table, EvidenceRail on the payment page). */
  rail: RailInput;
  reviews: number;
  duplicates: number;
}

export function paymentRow(p: CanonicalPayment, recs: Map<string, PaymentRecord>, reviews: number): PaymentRow {
  const anchor = recs.get(p.anchor.recordId);
  const providers = p.timeline.filter((t) => t.kind === "provider").map((t) => recs.get(t.recordId) as ProviderRecord)
    .filter((r) => r && r.type === "principal");
  const current = providers[providers.length - 1];
  const title = anchor?.kind === "instruction" ? anchor.instructionId
    : anchor?.kind === "provider" ? `${anchor.provider} ${anchor.providerPaymentId}` : p.paymentId;
  const chainRec = p.timeline.map((t) => recs.get(t.recordId)).find((r) => r?.kind === "chain_transfer");
  return {
    paymentId: p.paymentId, title,
    amount: anchor && "amount" in anchor && anchor.amount ? displayAmount(anchor.amount) : undefined,
    asset: anchor?.kind === "instruction" ? anchor.token : anchor?.kind === "provider" ? anchor.currency : undefined,
    chain: chainRec?.kind === "chain_transfer" ? CHAIN_NAMES[chainRec.chain] : anchor?.kind === "instruction" && anchor.chain ? CHAIN_NAMES[anchor.chain] : undefined,
    providerStatus: current ? { raw: current.statusRaw, meaning: current.statusMeaning, provider: current.provider } : undefined,
    legs: LEG_ORDER.map((leg) => ({ leg, ...legStatus(p.legs[leg]) })),
    rail: railFromLegs(p.legs),
    reviews, duplicates: p.duplicateRecords.length,
  };
}

export const MEANING_LABELS: Record<ProviderRecord["statusMeaning"], string> = {
  pending: "Pending", awaiting_approval: "Awaiting approval", processing: "Processing", on_hold: "On hold",
  provider_reports_complete: "Provider reports complete (not proof of credit)",
  cancelled: "Cancelled", expired: "Expired", underpaid: "Underpaid", overpaid: "Overpaid", returned: "Returned",
  unmapped: "Not in mapping",
};

export function sourceLabel(s: SourceRef): { text: string; href?: string } {
  switch (s.kind) {
    case "file": return { text: `${s.fileName} line ${s.line} · ${s.mappingId} v${s.mappingVersion}` };
    case "chain": return { text: "Explorer", href: s.url };
    case "deposit_ledger": return { text: `File B line ${s.line}` };
  }
}

export { describe };

/** The kind and code of an inbox item, in words. */
export function codeLabel(i: InboxItem): string {
  if (i.kind === "review") return `Review · ${REVIEW_REASONS[i.code.replace("review:", "") as ReviewReason] ?? i.code}`;
  if (i.family === "deposit") return `Deposit · ${i.code}`;
  return EXCEPTION_LABELS[i.code as PaymentExceptionCode] ?? i.code;
}
