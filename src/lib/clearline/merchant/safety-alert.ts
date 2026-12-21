/**
 * SA (v3 finish list): the SafetyAlert input for a /control payment or exception, from the merchant engine's own
 * deciding rule and the stored transfer. Pure. Shown on /control/merchant/payments/[orderId] and
 * /control/merchant/exceptions/[id] (decision B52):
 * - The kind comes only from the engine's rule (SAFETY_TYPES, the same map the suggested fix uses); nothing is
 *   inferred from amounts or names, so a payment the engine did not flag never shows an alert.
 * - Evidence is the chain's own fields (network, token contract, tx, from, to); the invoice's expected network is
 *   passed in when the invoice is priced in a token (its network). Freeze "could not check" (issuer read unavailable) comes in part 2 with the
 *   engine's freeze reads.
 */
import type { SafetyAlertInput } from "@/components/ui/safety";
import { SAFETY_TYPES } from "./suggest-fix";

export interface SafetyTransfer { network: string; symbol: string; tokenContract: string; txHash: string; from: string; to: string }

export function safetyAlertFromMatch(ruleId: string | null | undefined, transfer: SafetyTransfer | null, expectedNetwork?: string | null): SafetyAlertInput | null {
  const kind = ruleId ? SAFETY_TYPES[ruleId] : undefined;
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
  if (kind === "frozen_address" && transfer) return { ...base, address: ruleId === "M1.identity.issuer_frozen_sender" ? transfer.from : transfer.to };
  return base;
}
