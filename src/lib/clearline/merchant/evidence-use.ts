/**
 * v1/ledger-grade part 3: single-use evidence (UTXO-style). Pure: same input, same output; no I/O.
 *
 * Every piece of evidence (a chain transfer, a bank line, a provider settlement line) is a claim that can be consumed
 * ONCE: by exactly one consumer (a payment, i.e. an order, or a settlement batch for the bank line that settles the
 * batch as a whole), or explicitly split across named consumers with parts that sum exactly to the evidence amount.
 *
 * - A closing match (matched / matched with difference) consumes its chain transfers and the settlement lines that put
 *   its payment in its batch. A tied batch consumes its bank line (the bank line settles the BATCH; its payments are
 *   tied to the batch by the settlement report, never by sharing the bank line).
 * - Evidence already held by another consumer is refused: "This bank line (L-1) already settles batch B-1". A consumer
 *   that already holds it (a re-run on the same data) keeps it: consuming again for the SAME consumer is not a reuse.
 * - Two consumers of this run claiming the same unheld evidence are both refused: Clearline does not choose.
 * - A split (person-made parts) is honoured only for its named consumers, and only when its parts sum exactly.
 * Thresholds and every other rule are unchanged: the guard can only make a closing decision stricter.
 */
import { abs } from "./amounts";
import { transferKey } from "./indexes";
import type { Attention, Decision, MatchRecord, Owner, ReconcileInput } from "./types";

export type EvidenceKind = "chain_transfer" | "bank_line" | "settlement_payment_line" | "settlement_batch_line";
export type ConsumerKind = "payment" | "settlement_batch";
export const EVIDENCE_KINDS: readonly EvidenceKind[] = ["chain_transfer", "bank_line", "settlement_payment_line", "settlement_batch_line"];
export const CONSUMER_KINDS: readonly ConsumerKind[] = ["payment", "settlement_batch"];

export interface Consumer { kind: ConsumerKind; id: string }
export interface EvidenceRef { kind: EvidenceKind; key: string; amount: bigint; label: string }
/**
 * What a closing decision (or a tied batch) would consume. `amount` is what the consumer uses of the evidence (absent =
 * all of it). Every claim the engine makes today uses the whole evidence (a transfer pays one order; a bank line settles
 * one batch, tied to the cent), so a split part is honoured only for a consumer whose use equals its part exactly.
 */
export interface EvidenceClaim { evidence: EvidenceRef; consumer: Consumer; amount?: bigint }
/** An active row of the consumption ledger (evidence_consumptions), as the server loads it. */
export interface HeldConsumption {
  evidenceKind: EvidenceKind; evidenceKey: string; evidenceAmount: bigint; share: "whole" | "part";
  consumerKind: ConsumerKind; consumerId: string; amount: bigint;
  /** The consumer is re-decided by this run (an open payment or a batch of this entity), so its whole row may be released. */
  reDecided: boolean;
  /** The ledger row's id (server only; the engine never reads it). */
  ref?: string;
}
export type RefusalReason = "already_consumed" | "contested" | "not_a_named_part" | "split_not_exact" | "share_differs";
export interface EvidenceRefusal { evidence: EvidenceRef; consumer: Consumer; reason: RefusalReason; heldBy: Consumer[]; attention: Attention }
export interface EvidencePlan {
  /** New whole consumptions to record. */
  consume: EvidenceClaim[];
  /** Held rows a claimant of this run keeps (no new row). */
  kept: HeldConsumption[];
  /** Whole rows of re-decided consumers that no longer claim their evidence. */
  release: HeldConsumption[];
  refusals: EvidenceRefusal[];
}

export const SINGLE_USE_RULE = "M5.evidence.single_use" as const;
const CLOSING: ReadonlySet<Decision> = new Set(["matched", "matched_with_difference"]);
export const isClosingDecision = (d: Decision): boolean => CLOSING.has(d);

/** The consumer id given for a holder in an entity outside the member's entity scope (the database never names it). */
export const OUTSIDE_SCOPE_CONSUMER = "~outside-your-entities~";
const consumerLabel = (c: Consumer): string => (c.id === OUTSIDE_SCOPE_CONSUMER ? "a payment outside your entities" : c.kind === "payment" ? c.id : `batch ${c.id}`);
const sameConsumer = (a: Consumer, b: Consumer): boolean => a.kind === b.kind && a.id === b.id;
const ekey = (e: { kind: EvidenceKind; key: string }): string => `${e.kind}#${e.key}`;
const listOf = (xs: string[]): string => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** "This chain transfer (tron 0xab… log 3)" / "This bank line (L-1)" … as a person reads the evidence. */
export function evidenceNoun(e: Pick<EvidenceRef, "kind" | "label">): string {
  const noun = { chain_transfer: "chain transfer", bank_line: "bank line", settlement_payment_line: "settlement line", settlement_batch_line: "settlement batch line" }[e.kind];
  return `This ${noun} (${e.label})`;
}

/**
 * The exact-split check, the same in the engine and in the database (drizzle/0091): at least two named parts, each a
 * positive amount, no consumer named twice, and the parts sum EXACTLY to the evidence amount. Returns why not, or null.
 */
export function splitProblem(evidenceAmount: bigint, parts: readonly { consumer: Consumer; amount: bigint }[]): string | null {
  if (evidenceAmount <= 0n) return "The evidence has no amount to split.";
  if (parts.length < 2) return "A split names at least two parts.";
  if (parts.some((p) => p.amount <= 0n)) return "Every part of a split is a positive amount.";
  if (new Set(parts.map((p) => `${p.consumer.kind}|${p.consumer.id}`)).size !== parts.length) return "A split names each payment or batch once.";
  const total = parts.reduce((a, p) => a + p.amount, 0n);
  if (total !== evidenceAmount) return `The parts sum to ${total}, not to the evidence amount ${evidenceAmount}: a split must sum exactly.`;
  return null;
}

/** Key of a per-payment settlement line (a payment row by its payment id, a refund row by its refund id). */
export const settlementPaymentLineKey = (l: { batchId: string; kind?: "payment" | "refund"; providerPaymentId: string; refundId?: string }): string =>
  `${l.batchId}|${l.kind ?? "payment"}|${l.kind === "refund" ? l.refundId ?? l.providerPaymentId : l.providerPaymentId}`;
/** Key of a settlement report line (a payment line by its payment id or order, a refund line by its refund id or order). */
export const settlementBatchLineKey = (l: { batchId: string; kind: "payment" | "refund"; providerPaymentId?: string; refundId?: string; orderId: string }): string =>
  `${l.batchId}|${l.kind}|${(l.kind === "refund" ? l.refundId : l.providerPaymentId) ?? l.orderId}`;

/** Phase 1: the bank line each tied batch consumes (the bank line settles the batch as a whole). */
export function batchClaims(input: ReconcileInput, bridges: readonly { batchId: string; bankLineId: string | null; tied: boolean }[]): EvidenceClaim[] {
  const lines = new Map(input.bankLines.map((l) => [l.bankLineId, l] as const));
  const out: EvidenceClaim[] = [];
  for (const b of bridges) {
    const l = b.tied && b.bankLineId ? lines.get(b.bankLineId) : undefined;
    if (!l || l.amountMinor === 0n) continue;
    out.push({ evidence: { kind: "bank_line", key: l.bankLineId, amount: abs(l.amountMinor), label: l.bankLineId }, consumer: { kind: "settlement_batch", id: b.batchId } });
  }
  return out;
}

/** Phase 2: what each closing payment consumes: its chain transfers, and the settlement lines putting it in its batch. */
export function paymentClaims(input: ReconcileInput, records: readonly MatchRecord[]): EvidenceClaim[] {
  const out: EvidenceClaim[] = [];
  const seen = new Set<string>();
  const push = (c: EvidenceClaim) => {
    const k = `${ekey(c.evidence)}|${c.consumer.kind}|${c.consumer.id}`;
    if (c.evidence.amount === 0n || seen.has(k)) return;
    seen.add(k);
    out.push(c);
  };
  for (const rec of records) {
    if (!isClosingDecision(rec.explanation.decision)) continue;
    const consumer: Consumer = { kind: "payment", id: rec.orderId };
    for (const t of rec.chain.transfers)
      push({ evidence: { kind: "chain_transfer", key: transferKey(t), amount: abs(t.amountBaseUnits), label: `${t.network} ${t.txHash} log ${t.logIndex}` }, consumer });
    const pids = new Set(rec.provider.records.map((r) => r.providerPaymentId));
    const batches = new Set(rec.bank.batchIds);
    for (const l of input.settlementPaymentLines ?? []) {
      if (!batches.has(l.batchId) || !pids.has(l.providerPaymentId)) continue;
      push({ evidence: { kind: "settlement_payment_line", key: settlementPaymentLineKey(l), amount: abs(l.grossMinor), label: `batch ${l.batchId}, ${l.kind === "refund" ? `refund ${l.refundId ?? l.providerPaymentId}` : `payment ${l.providerPaymentId}`}` }, consumer });
    }
    for (const l of input.batchLines) {
      if (!batches.has(l.batchId)) continue;
      const mine = l.kind === "payment" ? (l.providerPaymentId !== undefined ? pids.has(l.providerPaymentId) : l.orderId === rec.orderId) : l.orderId === rec.orderId;
      if (!mine) continue;
      push({ evidence: { kind: "settlement_batch_line", key: settlementBatchLineKey(l), amount: abs(l.amountMinor), label: `batch ${l.batchId}, ${l.kind} ${(l.kind === "refund" ? l.refundId : l.providerPaymentId) ?? l.orderId}` }, consumer });
    }
  }
  return out;
}

const OWNER: Record<EvidenceKind, Owner> = { chain_transfer: "Payment Operations", bank_line: "Treasury", settlement_payment_line: "Payment Operations", settlement_batch_line: "Payment Operations" };

const claimedAmount = (c: EvidenceClaim): bigint => c.amount ?? c.evidence.amount;

function refusal(c: EvidenceClaim, reason: RefusalReason, heldBy: Consumer[], parts: readonly HeldConsumption[] = []): EvidenceRefusal {
  const what = evidenceNoun(c.evidence);
  const who = listOf(heldBy.map(consumerLabel));
  const reasonText = {
    already_consumed: `${what} already settles ${who}. Evidence is used once, so it cannot also settle ${consumerLabel(c.consumer)}.`,
    contested: `${what} is claimed by both ${who}. Evidence is used once and Clearline does not choose between them.`,
    not_a_named_part: `${what} is split between ${listOf(parts.map((p) => `${consumerLabel({ kind: p.consumerKind, id: p.consumerId })} (${p.amount})`))}; ${consumerLabel(c.consumer)} is not one of the named parts.`,
    split_not_exact: `${what} has a recorded split whose parts do not sum exactly to its amount (${c.evidence.amount}), so no part of it is used.`,
    share_differs: `${what} is split: the part named for ${consumerLabel(c.consumer)} is ${parts.find((p) => p.consumerKind === c.consumer.kind && p.consumerId === c.consumer.id)?.amount ?? 0n}, but it would use ${claimedAmount(c)}. A part is never stretched to cover more.`,
  }[reason];
  const nextStep = {
    already_consumed: `Check which ${c.consumer.kind === "payment" ? "order" : "batch"} this evidence really belongs to. If it pays both, record an exact split of it between them; otherwise correct the record that points here, then run reconciliation again.`,
    contested: "Find out which one it belongs to (or record an exact split of it between them), correct the other record, then run reconciliation again.",
    not_a_named_part: "Check the recorded split with the person who made it; correct the split or the record that points here, then run reconciliation again.",
    split_not_exact: "Record the split again with parts that sum exactly to the evidence amount.",
    share_differs: "Check the recorded split against the settlement report and the bank statement; correct the split or the record that points here, then run reconciliation again.",
  }[reason];
  return { evidence: c.evidence, consumer: c.consumer, reason, heldBy, attention: { owner: OWNER[c.evidence.kind], reason: reasonText, nextStep } };
}

/**
 * Decide every claim against the ledger. Deterministic: claims are grouped by evidence and decided per group, in the
 * canonical order of the evidence key, then of the consumer.
 */
export function planEvidence(claims: readonly EvidenceClaim[], held: readonly HeldConsumption[] = []): EvidencePlan {
  const plan: EvidencePlan = { consume: [], kept: [], release: [], refusals: [] };
  const byEvidence = new Map<string, EvidenceClaim[]>();
  for (const c of claims) { const k = ekey(c.evidence); const a = byEvidence.get(k); if (a) a.push(c); else byEvidence.set(k, [c]); }
  const heldBy = new Map<string, HeldConsumption[]>();
  for (const h of held) { const k = ekey({ kind: h.evidenceKind, key: h.evidenceKey }); const a = heldBy.get(k); if (a) a.push(h); else heldBy.set(k, [h]); }
  const asConsumer = (h: HeldConsumption): Consumer => ({ kind: h.consumerKind, id: h.consumerId });
  const claimedBy = (cs: EvidenceClaim[], h: HeldConsumption) => cs.some((c) => sameConsumer(c.consumer, asConsumer(h)));
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  for (const k of [...new Set([...byEvidence.keys(), ...heldBy.keys()])].sort(order)) {
    const cs = [...(byEvidence.get(k) ?? [])].sort((a, b) => order(`${a.consumer.kind}|${a.consumer.id}`, `${b.consumer.kind}|${b.consumer.id}`));
    const hs = heldBy.get(k) ?? [];
    // a re-decided consumer's whole row that it no longer claims is released (the payment changed)
    const released = hs.filter((h) => h.share === "whole" && h.reDecided && !claimedBy(cs, h));
    plan.release.push(...released);
    const holders = hs.filter((h) => !released.includes(h));
    if (!cs.length) continue;
    const parts = holders.filter((h) => h.share === "part");
    if (parts.length) {
      const exact = splitProblem(parts[0].evidenceAmount, parts.map((p) => ({ consumer: asConsumer(p), amount: p.amount }))) === null && parts.every((p) => p.evidenceAmount === parts[0].evidenceAmount);
      for (const c of cs) {
        const mine = parts.find((p) => sameConsumer(asConsumer(p), c.consumer));
        if (!exact) plan.refusals.push(refusal(c, "split_not_exact", parts.map(asConsumer)));
        else if (mine && mine.amount === claimedAmount(c)) { if (!plan.kept.includes(mine)) plan.kept.push(mine); }
        else if (mine) plan.refusals.push(refusal(c, "share_differs", parts.map(asConsumer), parts));
        else plan.refusals.push(refusal(c, "not_a_named_part", parts.map(asConsumer), parts));
      }
      continue;
    }
    const whole = holders.filter((h) => h.share === "whole");
    if (whole.length) {
      for (const c of cs) {
        const mine = whole.find((h) => sameConsumer(asConsumer(h), c.consumer));
        if (mine) { if (!plan.kept.includes(mine)) plan.kept.push(mine); }
        else plan.refusals.push(refusal(c, "already_consumed", whole.map(asConsumer)));
      }
      continue;
    }
    if (cs.length === 1) plan.consume.push(cs[0]);
    else for (const c of cs) plan.refusals.push(refusal(c, "contested", cs.map((x) => x.consumer)));
  }
  return plan;
}

/**
 * planEvidence until nothing changes: a consumer refused one piece of evidence does not close, so it consumes nothing
 * (its other claims are withdrawn and its whole rows released); withdrawing them may settle nothing else, because a
 * contested or held evidence stays refused for every other claimant. Terminates: the refused set only grows.
 */
export function planConsumers(claims: readonly EvidenceClaim[], held: readonly HeldConsumption[] = []): EvidencePlan {
  const ck = (c: Consumer) => `${c.kind}|${c.id}`;
  const refused = new Set<string>();
  const refusals: EvidenceRefusal[] = [];
  for (;;) {
    const p = planEvidence(claims.filter((c) => !refused.has(ck(c.consumer))), held);
    const newly = p.refusals.filter((r) => !refused.has(ck(r.consumer)));
    if (!newly.length) return { ...p, refusals };
    for (const r of newly) { refused.add(ck(r.consumer)); refusals.push(r); }
  }
}

/** Merge two plans (phase 1: bank lines of batches; phase 2: payments). */
export function mergePlans(a: EvidencePlan, b: EvidencePlan): EvidencePlan {
  return { consume: [...a.consume, ...b.consume], kept: [...a.kept, ...b.kept], release: [...a.release, ...b.release], refusals: [...a.refusals, ...b.refusals] };
}

/** Held rows for one evidence kind set (phase 1 only sees bank lines; phase 2 everything else). */
export const heldOfKinds = (held: readonly HeldConsumption[], kinds: readonly EvidenceKind[]) => held.filter((h) => kinds.includes(h.evidenceKind));
