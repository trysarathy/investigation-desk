/**
 * SA (v3 finish list): the SafetyAlert input for a /control payment or exception, from the merchant engine's own
 * deciding rule and the stored transfer. Pure. Shown on /control/merchant/payments/[orderId] and
 * /control/merchant/exceptions/[id] (decision B52):
 * - The kind comes only from the engine's rule (SAFETY_TYPES, the same map the suggested fix uses); nothing is
 *   inferred from amounts or names, so a payment the engine did not flag never shows an alert.
 * - Evidence is the chain's own fields (network, token contract, tx, from, to); the invoice's expected network is
 *   passed in when the invoice is priced in a token (its network).
 * - B274: the engine's "freeze check could not be read" rule (M1.identity.issuer_freeze_unknown) shows an amber
 *   freeze_unchecked alert. It is not in SAFETY_TYPES, so its suggested fix stays "Re-run when the data is in".
 */
import type { SafetyAlertInput } from "@/components/ui/safety";
import { SAFETY_TYPES } from "./suggest-fix";
import { normAddress } from "./config";
import { looksAlike } from "./poisoning";

const FREEZE_UNKNOWN = "M1.identity.issuer_freeze_unknown";

export interface SafetyTransfer { network: string; symbol: string; tokenContract: string; txHash: string; from: string; to: string }

/** address_poisoning: the look-alike in the transfer and the real address it imitates, when Clearline knows both. */
export interface PoisoningParties { lookalike: string; known: string }

/** B275: the addresses whose freeze read failed, from the engine's own history entry for that rule (older runs have none). */
export function freezeUnreadOf(history: readonly { ruleId: string; freezeUnread?: unknown }[] | null | undefined): string[] {
  const h = history?.find((x) => x.ruleId === FREEZE_UNKNOWN && Array.isArray(x.freezeUnread));
  return h ? (h.freezeUnread as unknown[]).filter((a): a is string => typeof a === "string" && a.length > 0) : [];
}

export function safetyAlertFromMatch(ruleId: string | null | undefined, transfer: SafetyTransfer | null, expectedNetwork?: string | null, poisoning?: PoisoningParties | null, freezeUnread?: readonly string[]): SafetyAlertInput | null {
  const kind = ruleId === FREEZE_UNKNOWN ? "freeze_unchecked" : ruleId ? SAFETY_TYPES[ruleId] : undefined;
  if (!kind) return null;
  const evidence = transfer ? [
    { label: "Network", value: transfer.network },
    { label: "Token contract", value: transfer.tokenContract },
    { label: "Transaction", value: transfer.txHash },
    { label: "From", value: transfer.from },
    { label: "To", value: transfer.to },
  ] : [];
  const base = { kind, network: transfer?.network ?? null, token: transfer?.symbol ?? null, evidence };
  if (kind === "wrong_network") return { ...base, expectedNetwork: expectedNetwork ?? null };
  if (kind === "address_poisoning" && poisoning) return { ...base, lookalike: poisoning.lookalike, known: poisoning.known };
  if (kind === "freeze_unchecked" && freezeUnread?.length) return { ...base, unchecked: [...freezeUnread] };
  if (kind === "frozen_address" && transfer) return { ...base, address: ruleId === "M1.identity.issuer_frozen_sender" ? transfer.from : transfer.to };
  return base;
}

/**
 * v4 M4 (B270): the transfer a transfer-level exception was raised on, from its id ("EX-<tx hash>-<log index>", match.ts
 * step 1/2). An unidentified receipt ("EX-UR-…") and an invoice's exception ("EX-<order id>") are not these. A hash has
 * no "-" on any network Clearline reads (hex, 0x hex or base58) and is at least 20 characters long.
 */
export function transferOfExceptionId(id: string): { txHash: string; logIndex: number } | null {
  if (id.startsWith("EX-UR-")) return null;
  const m = /^EX-([0-9A-Za-z]{20,120})-(\d{1,9})$/.exec(id);
  return m ? { txHash: m[1], logIndex: Number(m[2]) } : null;
}

export interface SentTransfer { network: string; from: string; to: string; amountBaseUnits: bigint }

/**
 * v4 M4 (B271): the real sender a dust or zero-value transfer to a deposit address imitates, the same test the engine
 * applies (match.ts identifyAndReference, A3): a sender of a real payment (above the sender-fee bound) to that same
 * address, on the same network, whose address looks like the dust's sender at both visible ends but is different.
 * Pure. Only a dust transfer (at most the bound) can have one; with none, or more than one look-alike candidate,
 * nothing is named (the alert then says "an address you already know").
 */
export function mimickedSender(dust: SentTransfer, others: readonly SentTransfer[], boundBaseUnits: bigint): string | null {
  if (dust.amountBaseUnits > boundBaseUnits) return null;
  const to = normAddress(dust.network, dust.to);
  const found = new Map<string, string>();
  for (const o of others) {
    if (o.network !== dust.network || o.amountBaseUnits <= boundBaseUnits || normAddress(o.network, o.to) !== to) continue;
    if (looksAlike(dust.network, o.from, dust.from) && !found.has(normAddress(o.network, o.from))) found.set(normAddress(o.network, o.from), o.from);
  }
  return found.size === 1 ? [...found.values()][0] : null;
}
