import "server-only";
import { eq } from "drizzle-orm";
import { toleranceBand } from "@/lib/clearline/merchant/allocations";
import { OVERPAYMENT_RULES, isDuplicatePayment, type DuplicateCheckInput } from "@/lib/clearline/merchant/duplicate-payment";
import type { Tx } from "./db/client";
import * as t from "./db/schema";

/**
 * v4 M2 (B106): which of these stored match records are duplicate payments (duplicate-payment.ts), each judged with
 * its own entity's tolerance band. Read-only; the caller's transaction (RLS-scoped) reads the policies. An entity with
 * no matching policy has no band, so nothing there is called a duplicate.
 */
export async function duplicateOrders(tx: Tx, orgId: string, ms: readonly (typeof t.matchRecords.$inferSelect)[]): Promise<Set<string>> {
  const over = ms.filter((m) => OVERPAYMENT_RULES.has(m.ruleId));
  if (!over.length) return new Set();
  const pols = new Map((await tx.select().from(t.merchantPolicy).where(eq(t.merchantPolicy.orgId, orgId))).map((p) => [p.entityId, p]));
  const out = new Set<string>();
  for (const m of over) {
    const ledger = m.ledger as DuplicateCheckInput["ledger"] & { invoice: { entityId: string } };
    const chain = m.chain as { transfers?: DuplicateCheckInput["transfers"] } | null;
    const provider = m.provider as { records?: DuplicateCheckInput["records"] } | null;
    const pol = ledger ? pols.get(ledger.invoice.entityId) : undefined, amt = ledger?.invoice.amountMinor ?? null;
    const band = pol && amt !== null
      ? toleranceBand(BigInt(amt) < 0n ? -BigInt(amt) : BigInt(amt), { tolerancePct: pol.toleranceBps, toleranceAbsMinor: pol.toleranceAbsMinor, toleranceCombine: pol.toleranceCombine as "larger" | "smaller" })
      : null;
    if (isDuplicatePayment({ ruleId: m.ruleId, ledger, transfers: chain?.transfers ?? [], records: provider?.records ?? [] }, band)) out.add(m.orderId);
  }
  return out;
}
