/**
 * v3 Step 3 (master prompt §6.4): rank candidate invoices for a payment the engine did not close, Fellegi–Sunter
 * style. Each field (reference, customer wallet, amount, date, network) agrees, disagrees or is unknown, and adds
 * log2(m/u) or log2((1−m)/(1−u)) bits of evidence. Unknown adds 0.
 *
 * RANK AND EXPLAIN ONLY. It never closes anything, the band is a stated cut on the total (RANK_BANDS), and no
 * percentage is shown: the m/u values below are hand-set starting points, NOT fitted to labelled data (§6.7,
 * docs/MATCHING_EVALS.md §3). Amount comparison is exact bigint; only the weights are floats.
 */
import type { NetworkId } from "./types";

export interface RankPayment { amountMinor: bigint; network: NetworkId; from: string; at: string; reference?: string }
export interface RankInvoice {
  orderId: string; customerId: string; openMinor: bigint; issuedAt: string; dueAt?: string;
  expectedNetwork?: NetworkId; reference?: string;
}
export type MatchBandLevel = "High" | "Medium" | "Low";
export interface FieldEvidence { field: "reference" | "wallet" | "amount" | "date" | "network"; outcome: "agree" | "near" | "disagree" | "unknown"; bits: number; reason: string }
export interface RankedCandidate { orderId: string; customerId: string; totalBits: number; band: MatchBandLevel; fields: FieldEvidence[] }
export interface RankResult { candidates: RankedCandidate[]; closeCall: boolean; sentence: string }

/** Hand-set m (P(agree | true match)) and u (P(agree | not a match)). ASSUMPTION until calibrated. */
export const FS_PARAMS = {
  reference: { m: 0.95, u: 0.001 },
  wallet: { m: 0.9, u: 0.01 },
  amount: { m: 0.85, u: 0.02, mNear: 0.1, uNear: 0.08 },
  date: { m: 0.95, u: 0.4 },
  network: { m: 0.98, u: 0.5 },
} as const;
export const RANK_BANDS = { High: 12, Medium: 5 } as const;
/** Two candidates within this many bits are a close call: say so instead of leaning on the top one. */
export const CLOSE_CALL_BITS = 2;
const NEAR_BPS = 500n; // within 5 % counts as "near"
const DAY = 86_400_000;

const lg = (x: number): number => Math.round(Math.log2(x) * 100) / 100;
const agree = (p: { m: number; u: number }) => lg(p.m / p.u);
const disagree = (p: { m: number; u: number }) => lg((1 - p.m) / (1 - p.u));
const abs = (n: bigint) => (n < 0n ? -n : n);

function fields(p: RankPayment, inv: RankInvoice, wallets: ReadonlyMap<string, string>, toleranceMinor: bigint): FieldEvidence[] {
  const out: FieldEvidence[] = [];
  const P = FS_PARAMS;
  if (!p.reference || !inv.reference) out.push({ field: "reference", outcome: "unknown", bits: 0, reason: "No reference on both sides." });
  else if (p.reference.trim().toLowerCase() === inv.reference.trim().toLowerCase()) out.push({ field: "reference", outcome: "agree", bits: agree(P.reference), reason: `Same reference ${inv.reference}.` });
  else out.push({ field: "reference", outcome: "disagree", bits: disagree(P.reference), reason: `Different reference (${p.reference} vs ${inv.reference}).` });

  const owner = wallets.get(p.from.toLowerCase());
  if (owner === undefined) out.push({ field: "wallet", outcome: "unknown", bits: 0, reason: "Sending wallet not yet linked to a customer." });
  else if (owner === inv.customerId) out.push({ field: "wallet", outcome: "agree", bits: agree(P.wallet), reason: "Sent from a wallet this customer has paid from before." });
  else out.push({ field: "wallet", outcome: "disagree", bits: disagree(P.wallet), reason: "Sent from a wallet linked to another customer." });

  const diff = p.amountMinor - inv.openMinor;
  if (abs(diff) <= toleranceMinor) out.push({ field: "amount", outcome: "agree", bits: agree(P.amount), reason: "Amount within your tolerance of the open balance." });
  else if (inv.openMinor > 0n && abs(diff) * 10_000n <= inv.openMinor * NEAR_BPS) out.push({ field: "amount", outcome: "near", bits: lg(P.amount.mNear / P.amount.uNear), reason: "Amount within 5% of the open balance, outside tolerance." });
  else out.push({ field: "amount", outcome: "disagree", bits: disagree(P.amount), reason: "Amount far from the open balance." });

  const at = Date.parse(p.at), from = Date.parse(inv.issuedAt) - DAY, to = Date.parse(inv.dueAt ?? inv.issuedAt) + 30 * DAY;
  if (Number.isNaN(at) || Number.isNaN(from)) out.push({ field: "date", outcome: "unknown", bits: 0, reason: "Date missing." });
  else if (at >= from && at <= to) out.push({ field: "date", outcome: "agree", bits: agree(P.date), reason: "Paid between the invoice date and 30 days after it was due." });
  else out.push({ field: "date", outcome: "disagree", bits: disagree(P.date), reason: "Paid outside the invoice's date window." });

  if (!inv.expectedNetwork) out.push({ field: "network", outcome: "unknown", bits: 0, reason: "Invoice names no network." });
  else if (inv.expectedNetwork === p.network) out.push({ field: "network", outcome: "agree", bits: agree(P.network), reason: "Paid on the network the invoice asked for." });
  else out.push({ field: "network", outcome: "disagree", bits: disagree(P.network), reason: `Paid on ${p.network}, the invoice asked for ${inv.expectedNetwork}.` });
  return out;
}

const bandOf = (bits: number): MatchBandLevel => (bits >= RANK_BANDS.High ? "High" : bits >= RANK_BANDS.Medium ? "Medium" : "Low");

/**
 * @param wallets lower-cased sending address → customerId, from wallets a person confirmed (§6.5).
 * Returns at most `limit` candidates, highest evidence first, ties by orderId (deterministic).
 */
export function rankCandidates(p: RankPayment, invoices: readonly RankInvoice[], wallets: ReadonlyMap<string, string>, toleranceMinor: bigint, limit = 5): RankResult {
  const all = invoices.filter((i) => i.openMinor > 0n).map((inv) => {
    const f = fields(p, inv, wallets, toleranceMinor);
    const totalBits = Math.round(f.reduce((a, x) => a + x.bits, 0) * 100) / 100;
    return { orderId: inv.orderId, customerId: inv.customerId, totalBits, band: bandOf(totalBits), fields: f };
  }).sort((a, b) => b.totalBits - a.totalBits || (a.orderId < b.orderId ? -1 : a.orderId > b.orderId ? 1 : 0));
  const candidates = all.slice(0, limit);
  if (candidates.length === 0) return { candidates, closeCall: false, sentence: "No open invoice to suggest. Assign the payment to a customer or put it in suspense." };
  const closeCall = candidates.length > 1 && candidates[0].totalBits - candidates[1].totalBits < CLOSE_CALL_BITS;
  const top = candidates[0];
  const why = top.fields.filter((x) => x.outcome === "agree").map((x) => x.reason.replace(/\.$/, "").toLowerCase()).join("; ");
  const sentence = closeCall
    ? `${candidates[0].orderId} and ${candidates[1].orderId} are too close to call. A person decides; a reference or the customer naming the invoice would settle it.`
    : `Best candidate ${top.orderId} (${top.band})${why ? `: ${why}` : ""}. A person confirms before it closes.`;
  return { candidates, closeCall, sentence };
}
